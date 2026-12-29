#!/usr/bin/env python3
"""Agent guard: a hook that Claude Code and Codex run before every shell command and GitHub merge or
auto-merge tool.

It stops the commands the agent rules (docs/agent-rules.md) say an agent never runs: merging a pull
request or turning on its auto-merge, pushing to `main` or a production branch (`release/X.Y`), and a
plain force-push. Pushing your own branch (`--force-with-lease` included), pushing a tag and turning
auto-merge off stay allowed. It reads the hook's JSON on stdin; exit 2 with a reason on stderr blocks the call in both
tools. With `session` as its argument it prints one line of context for a new session instead.

It reads the command text, so it is a guardrail for the usual forms, not a security boundary: a push
inside a script (familyfi-mobile's publish-screens.sh pushing to familyfi-screens, by design) is not
seen. The GitHub rulesets on `main` are the boundary. The same file is copied into every FamilyFi
repository; change it in familyfi first and copy it across. A production branch is cut through the API
(docs/operations.md, Production lines), which this guard lets through.
"""

import json
import os
import re
import shlex
import subprocess
import sys

PROTECTED = re.compile(r"^(?:refs/heads/)?(?:main|master|release/[0-9]+\.[0-9]+)$")
# git push options that take a value as the next word.
VALUED = {"-o", "--push-option", "--repo", "--receive-pack", "--exec"}
# A label that records the operator's approval, given to gh as a word of its own.
APPROVAL = re.compile(r"(?:--(?:add-)?label=|-l|labels\[\]=)?(?:[\w-]+,)*(?:rules_approved|breaking_api|api_override)(?:,[\w-]+)*")
REASON = "The agent rules (docs/agent-rules.md in familyfi) keep this for the operator: "


def protected_ref(ref):
    return bool(PROTECTED.match(ref.lstrip("+")))


def current_branch(cwd):
    try:
        out = subprocess.run(
            ["git", "-C", cwd, "rev-parse", "--abbrev-ref", "HEAD"],
            capture_output=True,
            text=True,
            timeout=5,
        )
        return out.stdout.strip()
    except (OSError, subprocess.SubprocessError):
        return ""


def check_push(args, cwd):
    """args: the words after `push`. Returns a reason to block, or None."""
    options, words = [], []
    skip = False
    for a in args:
        if skip:
            skip = False
        elif a.startswith("-"):
            options.append(a)
            skip = a in VALUED
        else:
            words.append(a)
    if any(o in ("--force", "-f") or (not o.startswith("--") and "f" in o[1:]) for o in options):
        return "a plain force-push. Use --force-with-lease on your own branch."
    if "--mirror" in options or "--all" in options or "--branches" in options:
        return "pushing every branch."
    # The first word is the remote, unless --repo named it.
    named_repo = any(o == "--repo" or o.startswith("--repo=") for o in options)
    refspecs = words if named_repo else words[1:]
    if "--delete" in options or "-d" in options:
        return "deleting main or a production branch." if any(protected_ref(w) for w in refspecs) else None
    if not refspecs:
        if "--tags" in options:
            return None  # tags only
        branch = current_branch(cwd)
        return f"pushing {branch} directly." if protected_ref(branch) else None
    for spec in refspecs:
        if spec.startswith("+"):
            return "a plain force-push. Use --force-with-lease on your own branch."
        target = spec.split(":", 1)[1] if ":" in spec else spec
        if spec.startswith(":") and protected_ref(target):
            return "deleting main or a production branch."
        if target in ("HEAD", "@"):
            target = current_branch(cwd)
        if protected_ref(target):
            return f"pushing to {target} directly. Open a pull request instead."
    return None


def check_words(words, cwd):
    if not words:
        return None
    # git [-C dir] [-c k=v] ... push ...
    if os.path.basename(words[0]) == "git":
        i = 1
        while i < len(words) and words[i].startswith("-"):
            if words[i] in ("-C", "-c", "--git-dir", "--work-tree"):
                if words[i] == "-C" and i + 1 < len(words):
                    cwd = os.path.join(cwd, words[i + 1])
                i += 2
            else:
                i += 1
        if i < len(words) and words[i] == "push":
            return check_push(words[i + 1 :], cwd)
        return None
    # bash -c "...": the string is a command line of its own.
    shell_c = next((i for i, w in enumerate(words[1:-1], 1) if re.match(r"^-[a-z]*c$", w)), None)
    if os.path.basename(words[0]) in ("bash", "sh", "zsh") and shell_c:
        inner = words[shell_c + 1]
        for inner_words in split_commands(inner):
            reason = check_words(inner_words, cwd)
            if reason:
                return reason
        return None
    if os.path.basename(words[0]) == "gh":
        rest = words[1:]
        # gh -R owner/repo pr merge ...: the repository flag can come before the subcommand.
        while rest and rest[0].startswith("-"):
            rest = rest[2:] if rest[0] in ("-R", "--repo") else rest[1:]
        # gh pr -R owner/repo merge ...: it can come after `pr` as well.
        if rest[:1] == ["pr"]:
            sub = rest[1:]
            while sub and sub[0].startswith("-"):
                sub = sub[2:] if sub[0] in ("-R", "--repo") else sub[1:]
            rest = ["pr", *sub]
        labelling = rest[:1] in (["pr"], ["issue"], ["api"]) and rest[1:2] != ["list"]
        if labelling and any(APPROVAL.fullmatch(word) for before, word in zip(["", *rest], rest) if before != "--remove-label"):
            return "adding a label that records the operator's approval. Tell the operator the pull request needs it."
        if rest[:2] == ["pr", "merge"] and ("--admin" in rest or "--disable-auto" not in rest):
            return "merging a pull request or turning on auto-merge. Bring it to ready and tell the operator."
        if rest[:1] == ["api"]:
            text = " ".join(rest)
            method = re.search(r"(?:-X|--method)[ =]?([A-Za-z]+)", text)
            verb = (method.group(1) if method else "").upper()
            if rest[1:2] == ["graphql"] and re.search(r"\b(?:mergePullRequest|enablePullRequestAutoMerge)\b", text):
                return "merging a pull request or turning on auto-merge. Bring it to ready and tell the operator."
            if re.search(r"/pulls/[^/\s]+/(?:merge|ccr/auto_merge)\b", text) and verb == "PUT":
                return "merging a pull request or turning on auto-merge. Bring it to ready and tell the operator."
            if re.search(r"/git/refs/heads/(?:main|master|release/[0-9])", text) and verb in ("PATCH", "POST", "DELETE"):
                return "moving main or a production branch through the API."
    return None


HEREDOC = re.compile(r"<<-?\s*(['\"]?)(\w+)\1([^\n]*)\n.*?\n\s*\2[ \t]*(?=\n|$)", re.S)


def split_commands(command):
    # A heredoc's body is data (a commit message, a file), not commands; the rest of its opening line is not.
    command = HEREDOC.sub(lambda m: " " + m.group(3), command)
    # A backslash before a newline continues the line; any other newline ends a command.
    command = re.sub(r"\\\r?\n", " ", command)
    try:
        lexer = shlex.shlex(command, posix=True, punctuation_chars=";&|()\n")
        lexer.whitespace = " \t\r"
        lexer.whitespace_split = True
        tokens = list(lexer)
    except ValueError:
        # Unbalanced quotes: still split on the shell's separators, so a later command is seen.
        tokens = []
        for part in re.split(r"(&&|\|\||[;&|()\n])", command):
            tokens.extend([part] if part and set(part) <= set(";&|()\n") else part.split())
    commands, current = [], []
    for token in tokens:
        if token and set(token) <= set(";&|()\n"):
            if current:
                commands.append(current)
            current = []
        else:
            current.append(token)
    if current:
        commands.append(current)
    # Leading VAR=value assignments, shell keywords and the usual wrappers don't change what runs.
    cleaned = []
    for words in commands:
        while words and (re.match(r"^[A-Za-z_][A-Za-z0-9_]*=", words[0]) or words[0] in ("env", "command", "time", "nohup", "sudo", "timeout", "if", "elif", "while", "until", "do", "then", "else", "!", "{")):
            # timeout's first word after it is the duration.
            words = words[2:] if words[0] == "timeout" else words[1:]
        cleaned.append(words)
    return cleaned


def check(event):
    tool = event.get("tool_name", "")
    tool_input = event.get("tool_input") or {}
    cwd = event.get("cwd") or os.getcwd()
    if re.search(r"merge_pull_request$", tool):
        return "merging a pull request or turning on auto-merge. Bring it to ready and tell the operator."
    if re.search(r"auto_merge$", tool) and "disable" not in tool:
        # A tool that sets auto-merge may still turn it off.
        if not (isinstance(tool_input, dict) and tool_input.get("enabled") is False):
            return "merging a pull request or turning on auto-merge. Bring it to ready and tell the operator."
    command = tool_input.get("command") if isinstance(tool_input, dict) else None
    if not isinstance(command, str):
        return None
    for words in split_commands(command):
        reason = check_words(words, cwd)
        if reason:
            return reason
    return None


def session_line():
    root = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
    version = ""
    try:
        with open(os.path.join(root, "package.json")) as f:
            version = json.load(f).get("version", "")
    except (OSError, ValueError):
        pass
    branch = current_branch(root)
    if not version:
        return
    minor = version.split(".")[1] if version.count(".") >= 2 else ""
    line = "pre-release (odd minor)" if minor.isdigit() and int(minor) % 2 else "production (even minor)"
    print(
        f"This checkout is {version} on {branch or 'an unknown branch'}: a {line} line. "
        "Odd minors go to testing only; an even minor is promoted or submitted only when the operator asks."
    )


def main():
    if sys.argv[1:] == ["session"]:
        session_line()
        return 0
    try:
        event = json.load(sys.stdin)
    except ValueError:
        return 0
    reason = check(event)
    if reason:
        print(REASON + reason, file=sys.stderr)
        return 2
    return 0


if __name__ == "__main__":
    sys.exit(main())
