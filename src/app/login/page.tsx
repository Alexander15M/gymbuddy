"use client";

import { useRouter } from "next/navigation";
import { type FormEvent, useState } from "react";
import { authClient } from "../../lib/auth/client";

export default function LoginPage() {
  const router = useRouter();
  const [mode, setMode] = useState<"signin" | "signup">("signin");
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      const res =
        mode === "signin"
          ? await authClient.signIn.email({ email, password })
          : await authClient.signUp.email({ email, password, name: name || email });

      if (res.error) {
        setError(res.error.message ?? "Authentication failed");
        return;
      }
      router.push("/");
      router.refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Authentication failed");
    } finally {
      setLoading(false);
    }
  }

  return (
    <main
      style={{
        maxWidth: "420px",
        margin: "4rem auto",
        padding: "2rem",
        backgroundColor: "#131a26",
        border: "1px solid #253147",
        borderRadius: "12px",
      }}
    >
      <h1 style={{ marginTop: 0, fontSize: "1.5rem" }}>
        {mode === "signin" ? "Sign in to Gym Agent" : "Create account"}
      </h1>

      <form onSubmit={onSubmit} style={{ display: "grid", gap: "0.9rem" }}>
        {mode === "signup" && (
          <label style={{ display: "grid", gap: "0.35rem", fontSize: "0.9rem" }}>
            Name
            <input
              type="text"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="Alex"
              style={inputStyle}
            />
          </label>
        )}

        <label style={{ display: "grid", gap: "0.35rem", fontSize: "0.9rem" }}>
          Email
          <input
            type="email"
            required
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            placeholder="you@example.com"
            style={inputStyle}
          />
        </label>

        <label style={{ display: "grid", gap: "0.35rem", fontSize: "0.9rem" }}>
          Password
          <input
            type="password"
            required
            minLength={8}
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            style={inputStyle}
          />
        </label>

        {error && (
          <p style={{ margin: 0, color: "#f87171", fontSize: "0.88rem" }}>
            {error}
          </p>
        )}

        <button type="submit" disabled={loading} style={buttonStyle}>
          {loading
            ? "Please wait..."
            : mode === "signin"
              ? "Sign in"
              : "Create account"}
        </button>
      </form>

      <button
        type="button"
        onClick={() => {
          setMode(mode === "signin" ? "signup" : "signin");
          setError(null);
        }}
        style={{
          marginTop: "1rem",
          background: "none",
          border: "none",
          color: "#38bdf8",
          cursor: "pointer",
          padding: 0,
          fontSize: "0.88rem",
        }}
      >
        {mode === "signin"
          ? "Need an account? Sign up"
          : "Already have an account? Sign in"}
      </button>
    </main>
  );
}

const inputStyle = {
  padding: "0.6rem 0.75rem",
  borderRadius: "8px",
  border: "1px solid #253147",
  backgroundColor: "#0b0f17",
  color: "#e6edf7",
  fontSize: "0.95rem",
} as const;

const buttonStyle = {
  padding: "0.65rem 1rem",
  borderRadius: "8px",
  border: "none",
  backgroundColor: "#38bdf8",
  color: "#0b0f17",
  fontWeight: 600,
  cursor: "pointer",
  fontSize: "0.95rem",
} as const;
