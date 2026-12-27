/**
 * The text a source file writes itself, which `check.mjs` refuses.
 * TypeScript is read by its parser. Neither a Swift nor a Kotlin compiler is in this repository's
 * CI, so their string literals are picked out here.
 *
 * Text is a literal with a letter, and a space or a leading capital; or one lowercase word chosen into
 * a template or straight into JSX (`"device"`, the `"s"` of a plural), which is a piece of a sentence. What
 * follows tells the text a person reads from what only a program or a developer does, by where it is and what
 * it looks like.
 */
import { createRequire } from "node:module";

/** TypeScript, loaded on first use: most of a run's time, and accepting a translation needs none of it. */
let ts;

/** What stands for each value put into a literal. */
const VALUE = "{…}";

/** `// not shown: <reason>`, or JSX's `{/* not shown: <reason> *\/}`, for the literals on its line. */
const NOT_SHOWN = /\/\/\s*not shown:\s*\S|\{\s*\/\*\s*not shown:(?!\s*\*\/)\s*\S.*?\*\/\s*\}/;

/** What a person says to Siri, and an action's sentence in Shortcuts: Swift takes both only as literals. */
const SIRI = /^\s*"[^"]*\\\(\.applicationName\)[^"]*",?$|^\s*Summary\("/;

/** Literals only a program reads, wherever they are. */
const CODE = [
  /^(GET|HEAD|POST|PUT|PATCH|DELETE|OPTIONS)$/,
  /^[A-Z0-9]+(_[A-Z0-9]+)+$/, // AN_ENVIRONMENT_NAME
  /^(UTC|(Africa|America|Antarctica|Asia|Atlantic|Australia|Europe|Indian|Pacific|Etc)(\/[\w+-]+)+)$/, // a time zone
  /^(User-Agent|Cache-Control|Retry-After|Set-Cookie|(CF|Content|If|X)-[A-Za-z-]+)$/, // a header
  /^Bearer\s/,
  /^[a-z]+\/[\w.+-]+;\s*[\w-]+=/, // a content type
  /^[A-Z][A-Za-z]*Error$/, // an error's name
  /^NFK?[CD]$/, // a Unicode form
  /\\[bdswBDSW]/, // a regular expression
  /^M(?=\s?-?[\d{])[MmLlHhVvCcSsQqTtAaZz\d\s.,{}…-]*$/, // an SVG path
  // CSS: a function or variable, a media query, or lengths.
  /:not\(|var\(--|\b(rgba?|hsla?|color-mix|linear-gradient|radial-gradient|calc|translate[XY]?|cubic-bezier)\(/,
  /^\((min|max|prefers)-[a-z-]+:/,
  /^(?=.*(px|rem|em|%|ms|deg|fr)(\s|$))((-?(\d+(\.\d+)?|\.\d+)(px|rem|em|vh|vw|pt|%|ms|s|deg|fr)?|\{…\}(px|%)?|solid|dashed|auto|none|inset)(\s+|$))+$/,
];

/** Whether every word is a utility class and they can't be a sentence: `flex gap-2`, not `sign-in expired`. */
function isClassList(text) {
  const words = text.replaceAll(VALUE, " ").replace(/\[[^\]\s]*\]/g, "[]").split(/\s+/).filter(Boolean);
  if (!words.length || words.some((word) => /[A-Z'’“”"]|[.!?,;:]$/.test(word))) return false;
  const joined = words.filter((word) => /[a-z\d]-[a-z\d[]|[a-z\]]:[a-z[]/.test(word));
  // A variant or a letter's value (`gap-2`, not the range `1-2`), with half the words to go with it.
  if (joined.some((word) => /[a-z]-[\d[]|:/.test(word))) return joined.length * 2 >= words.length;
  return joined.length >= 3 && joined.length === words.length;
}

const SENTENCE = /^\p{Lu}.*[.?!…]$/su;

/** Whether the words chosen into a template are pieces of a sentence: it is no path, identifier or class list. */
const isProse = (template) => !template.startsWith("/") && !/^\S*[-_:]\S*$/.test(template) && !isClassList(template);

/** Whether a literal's text is for a person; `piece` is one chosen into a sentence's template or JSX. */
function isText(text, piece) {
  // `%@` and `%02d` are where values go.
  const words = text.replaceAll(VALUE, "").replace(/%(\d+\$)?[-+0#]*\d*(\.\d+)?l{0,2}[@dfsx]/g, "");
  if (!/\p{L}/u.test(words) || !(/\s|^\p{Lu}/u.test(text) || (piece && /^\p{Ll}+$/u.test(text)))) return false;
  const trimmed = text.trim();
  return !CODE.some((pattern) => pattern.test(trimmed)) && !isClassList(trimmed);
}

const ENTITIES = {
  amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: "\u00a0", ensp: "\u2002", emsp: "\u2003", thinsp: "\u2009",
  middot: "·", bull: "•", hellip: "…", mdash: "—", ndash: "–", lsquo: "‘", rsquo: "’", ldquo: "“", rdquo: "”",
  lsaquo: "‹", rsaquo: "›", laquo: "«", raquo: "»", larr: "←", rarr: "→", uarr: "↑", darr: "↓", times: "×",
  minus: "−", deg: "°", copy: "©", reg: "®", trade: "™", check: "✓",
};

/** JSX text with its entities read. One not listed stays as written, so it is reported and not missed. */
function decode(text) {
  return text.replace(/&(#x[\da-f]+|#\d+|[a-z]+);/gi, (entity, name) => {
    if (name[0] !== "#") return ENTITIES[name] ?? entity;
    return String.fromCodePoint(Number(name[1].toLowerCase() === "x" ? `0${name.slice(1)}` : name.slice(1)));
  });
}

/** Names of props, properties and variables whose literals are styling or markup. */
const STYLING = /^(className|\w+ClassName|style|\w+Style|boxShadow|font(Family|Size|Weight|Variant\w*|Stretch|\w*Settings)?|\w*Font|MONO|mono)$/;
const MARKUP = /^(testID|data-testid|rel|d|viewBox)$/;

/** Whether a styling name holds code that draws, and so may write text: a function or JSX. */
function draws(value) {
  while (value && (ts.isJsxExpression(value) || ts.isParenthesizedExpression(value))) value = value.expression;
  return Boolean(value) && (ts.isFunctionLike(value) || ts.isJsxElement(value) || ts.isJsxSelfClosingElement(value) || ts.isJsxFragment(value));
}

/** Whether a node's text is for the code, not a person: a type, a key, styling, a developer's message. */
function isForCode(node) {
  const { parent } = node;
  if (ts.isTypeNode(node) || ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) return true;
  // "use client"
  if (ts.isExpressionStatement(node) && ts.isStringLiteral(node.expression)) return true;
  if (ts.isJsxAttribute(node) || ts.isPropertyAssignment(node) || ts.isVariableDeclaration(node)) {
    const name = node.name.getText();
    if (ts.isJsxAttribute(node) && MARKUP.test(name)) return true;
    if (STYLING.test(name) && !draws(node.initializer)) return true;
  }
  // { code: "AF" }
  if (ts.isPropertyAssignment(node) && node.name.getText() === "code" && /^["'][A-Z]{2,3}["']$/.test(node.initializer.getText())) return true;
  if (ts.isCallExpression(node) && /^console\.\w+$/.test(node.expression.getText())) return true;
  // The key in t("area.key") or words.t("area.key").
  if (ts.isCallExpression(parent) && parent.arguments[0] === node && /(^|\.)t$/.test(parent.expression.getText())) return true;
  if (!ts.isStringLiteral(node)) return false;
  if (parent.name === node || (ts.isElementAccessExpression(parent) && parent.argumentExpression === node)) return true;
  // A keyboard's key, compared or switched on.
  const isKey = (other) => ts.isPropertyAccessExpression(other) && other.name.text === "key";
  if (ts.isBinaryExpression(parent) && /^[!=]==?$/.test(parent.operatorToken.getText())) return isKey(parent.left) || isKey(parent.right);
  return ts.isCaseClause(parent) && isKey(parent.parent.parent.expression);
}

/** The text a node draws, with `{…}` for each value in it, or null when it is not text. */
function textOf(node) {
  if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) {
    return ts.isJsxAttribute(node.parent) ? decode(node.text) : node.text;
  }
  if (ts.isTemplateExpression(node)) return node.head.text + node.templateSpans.map((span) => VALUE + span.literal.text).join("");
  // JSX drops a line break and the indent around it.
  if (ts.isJsxText(node)) return decode(node.text.replace(/^\s*\n\s*|\s*\n\s*$/g, ""));
  return null;
}

/** Whether a literal is a branch of a choice put into a sentence's template, or drawn by JSX. */
function isPiece(node) {
  let branch = node;
  let { parent } = node;
  // Either side of `? :`, and what `??`, `||` or `&&` puts in.
  const chooses = () =>
    (ts.isConditionalExpression(parent) && parent.condition !== branch) ||
    (ts.isBinaryExpression(parent) && parent.right === branch && /^(\?\?|\|\||&&)$/.test(parent.operatorToken.getText()));
  while (ts.isParenthesizedExpression(parent) || chooses()) {
    branch = parent;
    parent = parent.parent;
  }
  if (branch === node) return false;
  if (ts.isTemplateSpan(parent)) return isProse(textOf(parent.parent));
  return ts.isJsxExpression(parent) && !ts.isJsxAttribute(parent.parent);
}

function typescriptLiterals(file, source) {
  ts ??= createRequire(import.meta.url)("typescript");
  const found = [];
  const parsed = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true);
  const visit = (node, inError) => {
    if (isForCode(node)) return;
    const text = textOf(node);
    if (text !== null) {
      const start = ts.isJsxText(node) ? node.pos + node.text.search(/\S/) : node.getStart();
      const piece = ts.isStringLiteral(node) && isPiece(node);
      found.push({ line: parsed.getLineAndCharacterOfPosition(start).line + 1, text, piece, developer: inError });
    }
    const error = inError || ((ts.isCallExpression(node) || ts.isNewExpression(node)) && /^(Type|Range)?Error$/.test(node.expression.getText()));
    ts.forEachChild(node, (child) => visit(child, error));
  };
  ts.forEachChild(parsed, (node) => visit(node, false));
  return found;
}

/** Calls whose literals only a developer reads: logs and annotations. */
const LOGS =
  /(^|\.)(logger|log|Log)\.\w+$|^(Logger|os_log|print|println|debugPrint|NSLog|@Suppress|@SerialName|@JvmName|@available)$/;
/** Calls that stop on a mistake, whose messages are a developer's unless written as a sentence, as with `Error`. */
const STOPS =
  /^(fatalError|precondition|preconditionFailure|assert|assertionFailure|(IllegalState|IllegalArgument|UnsupportedOperation)Exception)$/;
/** Argument labels, and calls by their first argument, that name something and show nothing. */
const NAMING_LABEL =
  /\b(forKey|key|systemName|systemImage|identifier|withIdentifier|named|suiteName|forHTTPHeaderField|forResource|withExtension|kind|category|subsystem|token|table)\s*:\s*$|\bdateFormat\s*=\s*$/;
const NAMING_CALL =
  /(^|\.)(accessibilityIdentifier|testTag|Name|Function|AsyncFunction|Events|Prop|Property|Constant|Image|Selector|NSClassFromString|NSSelectorFromString|getInstance|ofPattern|SimpleDateFormat|getStringExtra|putExtra|getSharedPreferences)$/;

const ESCAPES = { n: "\n", t: "\t", r: "\r" };

/** The literals of Swift or Kotlin source, comments skipped, those that only name or log something left out. */
function nativeLiterals(source, kotlin) {
  const found = [];
  /** The call each open bracket belongs to, or "". */
  const open = [];
  let at = 0;
  let line = 1;
  /** The code read so far, its literals and comments left out. */
  let code = "";

  const starts = (text) => source.startsWith(text, at);
  const take = () => {
    if (source[at] === "\n") line++;
    return source[at++];
  };

  function comment() {
    if (starts("//")) {
      while (at < source.length && source[at] !== "\n") at++;
      return;
    }
    let depth = 0;
    do {
      const change = starts("/*") ? 1 : starts("*/") ? -1 : 0;
      depth += change;
      if (change) at += 2;
      else take();
    } while (depth && at < source.length);
  }

  /** `outer` is the literal whose value this one is part of. */
  function literal(outer) {
    const hashes = /^#*/.exec(source.slice(at))[0];
    at += hashes.length;
    const quote = starts('"""') ? '"""' : '"';
    at += quote.length;
    const end = quote + hashes;
    const escape = `\\${hashes}`;
    // Listed before what its values hold, so that lines stay in order.
    const entry = { line, text: "" };
    const before = code.slice(-80);
    const call = open.at(-1) ?? "";
    // A branch: after `?`, `:`, `else` or Kotlin's `if (…)`.
    entry.piece = Boolean(outer) && /([?:)]|\belse)\s*$/.test(before) && isProse(outer.text);
    const forCode = open.some((name) => LOGS.test(name)) || NAMING_LABEL.test(before) || (/\($/.test(before.trimEnd()) && NAMING_CALL.test(call));
    // `error()` stops only in Kotlin; Swift's `.error("…")` is a case that carries what is shown.
    entry.developer = open.some((name) => STOPS.test(name) || (kotlin && name === "error"));
    if (!forCode) found.push(entry);
    // Only a triple-quoted literal runs over a line: a quote in a Swift regex opens none.
    while (at < source.length && !starts(end) && !(quote === '"' && source[at] === "\n")) {
      if (!(kotlin && quote === '"""') && starts(escape)) {
        at += escape.length;
        if (!kotlin && starts("(")) {
          take();
          value(")", entry);
          entry.text += VALUE;
          continue;
        }
        const unicode = /^u\{?([\da-fA-F]{1,8})\}?/.exec(source.slice(at, at + 12));
        if (unicode) {
          entry.text += String.fromCodePoint(Number.parseInt(unicode[1], 16));
          at += unicode[0].length;
        } else {
          const next = take();
          entry.text += ESCAPES[next] ?? next;
        }
      } else if (kotlin && starts("${")) {
        at += 2;
        value("}", entry);
        entry.text += VALUE;
      } else if (kotlin && /^\$[A-Za-z_]/.test(source.slice(at, at + 2))) {
        at += /^\$\w+/.exec(source.slice(at))[0].length;
        entry.text += VALUE;
      } else {
        entry.text += take();
      }
    }
    if (starts(end)) at += end.length;
    code = `${before}""`;
  }

  /** The code of a value put into a literal, up to the bracket that closes it. */
  function value(closing, outer) {
    const depth = open.length;
    while (at < source.length && !(source[at] === closing && open.length === depth)) step(outer);
    at++;
  }

  function step(outer) {
    if (starts("//") || starts("/*")) return comment();
    if (/^#*"/.test(source.slice(at, at + 8))) return literal(outer);
    // Kotlin's characters, where `'"'` opens no string.
    const character = kotlin && /^'(\\.[^'\n]*|[^'\\\n])'/.exec(source.slice(at, at + 12));
    if (character) {
      at += character[0].length;
      return;
    }
    const next = take();
    // A call keeps a leading dot (`.error`), which tells a member from a function of that name.
    if (next === "(") open.push(/\.?@?[A-Za-z_][\w.]*(?=\s*$)/.exec(code.slice(-80))?.[0] ?? "");
    else if (next === "[" || next === "{") open.push("");
    else if (next === ")" || next === "]" || next === "}") open.pop();
    code += next;
  }

  while (at < source.length) step();
  return found;
}

/** The text `source` writes itself, as `{ line, text }`, read as `file`'s name says. */
export function literalText(file, source) {
  const native = /\.(swift|kts?)$/.exec(file);
  const literals = native ? nativeLiterals(source, native[1] !== "swift") : typescriptLiterals(file, source);
  const lines = source.split("\n");
  return literals
    // A developer's message written as a sentence is shown where the error is caught.
    .filter(({ text, developer }) => !developer || SENTENCE.test(text))
    .filter(({ line, text, piece }) => isText(text, piece) && !NOT_SHOWN.test(lines[line - 1]) && !(native?.[1] === "swift" && SIRI.test(lines[line - 1])))
    .map(({ line, text }) => ({ line, text: text.trim().replace(/\s+/g, " ") }));
}
