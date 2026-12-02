"use client";

import { type FormEvent, useState } from "react";

interface ChatMsg {
  id: string;
  role: "user" | "assistant";
  content: string;
}

interface CoachChatPanelProps {
  initialMessages: ChatMsg[];
  initialDailyUsed: number;
  dailyLimit: number;
}

export function CoachChatPanel({
  initialMessages,
  initialDailyUsed,
  dailyLimit,
}: CoachChatPanelProps) {
  const [messages, setMessages] = useState<ChatMsg[]>(initialMessages);
  const [dailyUsed, setDailyUsed] = useState(initialDailyUsed);
  const [input, setInput] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function sendMessage(e: FormEvent) {
    e.preventDefault();
    const text = input.trim();
    if (!text || busy) return;

    setError(null);
    setBusy(true);
    setInput("");
    const tempId = `tmp-${Date.now()}`;
    setMessages((prev) => [...prev, { id: tempId, role: "user", content: text }]);

    try {
      const res = await fetch("/api/v1/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ message: text }),
      });

      const body = (await res.json().catch(() => null)) as {
        reply?: string;
        dailyUsed?: number;
        error?: string;
      } | null;

      if (!res.ok || !body?.reply) {
        setError(
          body?.error === "daily_limit_reached"
            ? `Daily limit reached (${dailyLimit} messages/day).`
            : "Coach request failed. Please try again.",
        );
        return;
      }

      setMessages((prev) => [
        ...prev,
        { id: `asst-${Date.now()}`, role: "assistant", content: body.reply! },
      ]);
      if (body.dailyUsed !== undefined) setDailyUsed(body.dailyUsed);
    } finally {
      setBusy(false);
    }
  }

  return (
    <section
      style={{
        display: "grid",
        gap: "0.9rem",
        padding: "1.25rem",
        backgroundColor: "#131a26",
        border: "1px solid #253147",
        borderRadius: "12px",
      }}
    >
      <div
        style={{
          display: "flex",
          justifyContent: "space-between",
          alignItems: "center",
          gap: "0.75rem",
        }}
      >
        <h2 style={{ margin: 0, fontSize: "1.1rem" }}>AI Gym Coach</h2>
        <span style={{ fontSize: "0.78rem", color: "#93a4bd" }}>
          {dailyUsed}/{dailyLimit} today · grounded in your logs &amp; Health data
        </span>
      </div>

      <div
        style={{
          display: "grid",
          gap: "0.6rem",
          maxHeight: "340px",
          overflowY: "auto",
          padding: "0.75rem",
          borderRadius: "10px",
          backgroundColor: "#0b0f17",
          border: "1px solid #253147",
        }}
      >
        {messages.length === 0 ? (
          <div style={{ color: "#93a4bd", fontSize: "0.88rem" }}>
            Ask about your progress, volume balance, recovery, or next-month
            targets (e.g. &ldquo;How is my bench progression looking?&rdquo; or
            &ldquo;¿Estoy recuperando bien según mi sueño y volumen?&rdquo;).
          </div>
        ) : (
          messages.map((m) => (
            <div
              key={m.id}
              style={{
                justifySelf: m.role === "user" ? "end" : "start",
                maxWidth: "85%",
                padding: "0.6rem 0.85rem",
                borderRadius: "10px",
                backgroundColor:
                  m.role === "user" ? "#1e3a5f" : "#192233",
                color: "#e6edf7",
                fontSize: "0.88rem",
                whiteSpace: "pre-wrap",
              }}
            >
              {m.content}
            </div>
          ))
        )}
      </div>

      {error && (
        <div style={{ color: "#f87171", fontSize: "0.84rem" }}>{error}</div>
      )}

      <form onSubmit={sendMessage} style={{ display: "flex", gap: "0.5rem" }}>
        <input
          type="text"
          value={input}
          onChange={(e) => setInput(e.target.value)}
          placeholder="Ask your coach..."
          disabled={busy || dailyUsed >= dailyLimit}
          style={{
            flex: 1,
            padding: "0.55rem 0.75rem",
            borderRadius: "8px",
            border: "1px solid #253147",
            backgroundColor: "#0b0f17",
            color: "#e6edf7",
            fontSize: "0.9rem",
          }}
        />
        <button
          type="submit"
          disabled={busy || !input.trim() || dailyUsed >= dailyLimit}
          style={{
            padding: "0.55rem 1rem",
            borderRadius: "8px",
            border: "none",
            backgroundColor: "#38bdf8",
            color: "#0b0f17",
            fontWeight: 600,
            cursor: "pointer",
          }}
        >
          {busy ? "..." : "Send"}
        </button>
      </form>
    </section>
  );
}
