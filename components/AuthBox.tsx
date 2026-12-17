"use client";

import { useState, type FormEvent } from "react";
import { supabase } from "@/lib/supabase";

type Msg = { kind: "" | "ok" | "error"; text: string };

/** Sign in, or create an account. Every account is private: each person only sees their own data. */
export default function AuthBox() {
  const [mode, setMode] = useState<"signin" | "signup">("signin");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<Msg>({ kind: "", text: "" });
  const signup = mode === "signup";

  const switchMode = () => {
    setMode(signup ? "signin" : "signup");
    setMsg({ kind: "", text: "" });
  };

  async function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = e.currentTarget;
    const email = (form.elements.namedItem("email") as HTMLInputElement).value.trim();
    const passwordInput = form.elements.namedItem("password") as HTMLInputElement;
    const password = passwordInput.value;
    const photographer = Boolean((form.elements.namedItem("photographer") as HTMLInputElement | null)?.checked);
    setBusy(true);

    if (signup) {
      setMsg({ kind: "", text: "Creating account…" });
      const { data, error } = await supabase.auth.signUp({
        email,
        password,
        options: {
          emailRedirectTo: window.location.origin + window.location.pathname,
          // Read once by the database when the account is created (see sql/15_photographers.sql).
          data: photographer ? { role: "photographer" } : {},
        },
      });
      setBusy(false);
      if (error) {
        setMsg({
          kind: "error",
          text: /password/i.test(error.message)
            ? "Password too weak: use at least 6 characters."
            : "Couldn't create the account. " + error.message,
        });
        return;
      }
      if (!data.session) {
        setMode("signin");
        passwordInput.value = "";
        setMsg({
          kind: "ok",
          text: "Account created. Check your email and click the confirmation link, then sign in here.",
        });
      }
      return;
    }

    setMsg({ kind: "", text: "Signing in…" });
    const { error } = await supabase.auth.signInWithPassword({ email, password });
    setBusy(false);
    if (error) {
      setMsg({
        kind: "error",
        text: /confirm/i.test(error.message)
          ? "Please confirm your email first: click the link we sent you."
          : "Wrong email or password.",
      });
    }
  }

  return (
    <form className="card form" onSubmit={onSubmit}>
      <p className="wide signin-note">
        Sign in, or create a free account. Your workouts, medical records and schedules are private: only you can see them.
      </p>
      <label>
        Email
        <input type="email" name="email" autoComplete="username" required />
      </label>
      <label>
        Password
        <input
          type="password"
          name="password"
          autoComplete={signup ? "new-password" : "current-password"}
          minLength={signup ? 6 : undefined}
          required
        />
      </label>
      {signup && (
        <label className="wide check-row">
          <input type="checkbox" name="photographer" />
          <span>
            <strong>I&apos;m a photographer.</strong> I&apos;ll upload gym photos to the members&apos; gallery.
          </span>
        </label>
      )}
      <button type="submit" className="btn wide" disabled={busy}>
        {signup ? "Create account" : "Sign in"}
      </button>
      <p className={`form-msg wide ${msg.kind}`} role="status">
        {msg.text}
      </p>
      <p className="wide signin-switch">
        <span>{signup ? "Already have an account?" : "No account yet?"}</span>
        <button type="button" className="link-btn" onClick={switchMode}>
          {signup ? "Sign in" : "Create account"}
        </button>
      </p>
    </form>
  );
}
