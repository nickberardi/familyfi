"use client";

import { useRef, useState, type ComponentProps } from "react";
import { StyleSheet, Text, TextInput, View, type TextInputInstance } from "react-native";

import { useWords } from "@/i18n/WordsProvider";
import { SIGN_IN_NOTE } from "@/lib/sign-in";

import { Alert } from "./Alert";
import { Button } from "./Button";
import { useUI } from "./UIContext";

/**
 * The sign-in form every client shows: username, password, the outcome, and the note on resets.
 * The caller signs in (`onSubmit` resolves to an error to show, or null) and moves on afterwards,
 * because the web and a paired phone reach `/api/v1/auth/login` differently.
 */
export function SignInForm({
  onSubmit,
  initialUsername = "",
  initialPassword = "",
  note,
  surface = "card",
  buttonStyle,
  buttonLabelStyle,
}: {
  onSubmit: (username: string, password: string) => Promise<string | null>;
  initialUsername?: string;
  /** Only the public demo fills this in, with the login it shows every visitor. */
  initialPassword?: string;
  /** The line under the button; how passwords are reset without it, and none for null, as the demo passes, where they are locked. */
  note?: string | null;
  /** `card` on a page (the web); `plain` sits the fields straight on a ground, filled with `field` (a phone's setup). */
  surface?: "card" | "plain";
  /** The submit button's platform shape and type, on top of the web's (`Button`'s `style` and `labelStyle`). */
  buttonStyle?: ComponentProps<typeof Button>["style"];
  buttonLabelStyle?: ComponentProps<typeof Button>["labelStyle"];
}) {
  const ui = useUI();
  const { t } = useWords();
  const shownNote = note === undefined ? t(SIGN_IN_NOTE) : note;
  const [username, setUsername] = useState(initialUsername);
  const [password, setPassword] = useState(initialPassword);
  const [error, setError] = useState("");
  const [pending, setPending] = useState(false);
  const [focused, setFocused] = useState<"username" | "password" | null>(null);
  const passwordField = useRef<TextInputInstance>(null);

  async function submit() {
    if (pending) return;
    setPending(true);
    setError("");
    try {
      setError((await onSubmit(username, password)) ?? "");
    } finally {
      setPending(false);
    }
  }

  const label = { fontFamily: ui.font, fontSize: 14, lineHeight: 20, fontWeight: "600" as const, color: ui.color("muted") };
  const input = (field: "username" | "password") => [
    styles.input,
    { fontFamily: ui.font, color: ui.color("ink"), borderColor: ui.color(focused === field ? "accent" : "line") },
    surface === "plain" && { backgroundColor: ui.color("field") },
    focused === field && { boxShadow: `0 0 0 3px ${ui.color("focus-ring")}` },
  ];

  return (
    <View style={surface === "card" ? [styles.card, { backgroundColor: ui.color("card"), borderColor: ui.color("line") }] : styles.plain}>
      <View style={styles.field}>
        <Text style={label}>{t("shell.signInUsername")}</Text>
        <TextInput
          aria-label={t("shell.signInUsername")}
          testID="sign-in-username"
          style={input("username")}
          value={username}
          onChangeText={setUsername}
          onFocus={() => setFocused("username")}
          onBlur={() => setFocused(null)}
          placeholder="admin"
          placeholderTextColor={ui.color("muted")}
          autoComplete="username"
          textContentType="username"
          autoCapitalize="none"
          autoCorrect={false}
          enterKeyHint="next"
          // Return submits once a password is filled in (as the web's form always did), else moves to it.
          onSubmitEditing={() => (password ? void submit() : passwordField.current?.focus())}
          // Keeps focus in the field when Return submits.
          {...keepFocusOnSubmit}
        />
      </View>
      <View style={styles.field}>
        <Text style={label}>{t("shell.signInPassword")}</Text>
        <TextInput
          ref={passwordField}
          aria-label={t("shell.signInPassword")}
          testID="sign-in-password"
          style={input("password")}
          value={password}
          onChangeText={setPassword}
          onFocus={() => setFocused("password")}
          onBlur={() => setFocused(null)}
          placeholder={t("shell.signInPasswordPlaceholder")}
          placeholderTextColor={ui.color("muted")}
          secureTextEntry
          autoComplete="current-password"
          textContentType="password"
          enterKeyHint="go"
          // Return keeps the field focused, so a wrong password can be retyped straight away.
          {...keepFocusOnSubmit}
          onSubmitEditing={() => void submit()}
        />
      </View>
      {error ? (
        <Alert tone="danger" role="alert" testID="sign-in-error">
          {error}
        </Alert>
      ) : null}
      <Button label={pending ? t("shell.signingIn") : t("shell.signIn")} disabled={pending} onPress={() => void submit()} testID="sign-in-submit" style={buttonStyle} labelStyle={buttonLabelStyle} />
      {shownNote ? <Text style={{ fontFamily: ui.font, fontSize: 14, lineHeight: 20, color: ui.color("muted") }}>{shownNote}</Text> : null}
    </View>
  );
}

// Return submits without leaving the field. React Native reads submitBehavior; react-native-web 0.21 reads only
// blurOnSubmit, which React Native 0.89 dropped from TextInput's props, so it rides in a spread. Each ignores the other.
const keepFocusOnSubmit = { submitBehavior: "submit", blurOnSubmit: false } as const;

const styles = StyleSheet.create({
  card: { gap: 14, borderWidth: 1, borderRadius: 14, padding: 20 },
  plain: { gap: 14 },
  field: { gap: 6 },
  input: { borderWidth: 1, borderRadius: 8, paddingHorizontal: 12, paddingVertical: 10, fontSize: 16, lineHeight: 24, outlineWidth: 0 },
});
