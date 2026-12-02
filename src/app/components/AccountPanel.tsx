"use client";

import { useRouter } from "next/navigation";
import { type FormEvent, useState } from "react";
import { authClient } from "../../lib/auth/client";

interface AccountPanelProps {
  email: string | null;
  accessStatus: "pending" | "approved" | "revoked";
  telegramLinked: boolean;
  telegramUsername: string | null;
}

interface LinkPayload {
  deepLink: string | null;
  code: string;
  expiresAt: string;
}

export function AccountPanel({
  email,
  accessStatus,
  telegramLinked,
  telegramUsername,
}: AccountPanelProps) {
  const router = useRouter();
  const [inviteCode, setInviteCode] = useState("");
  const [inviteError, setInviteError] = useState<string | null>(null);
  const [linkData, setLinkData] = useState<LinkPayload | null>(null);
  const [linkError, setLinkError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function redeemInvite(e: FormEvent) {
    e.preventDefault();
    setInviteError(null);
    setBusy(true);
    try {
      const res = await fetch("/api/v1/access/redeem", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ inviteCode }),
      });
      if (!res.ok) {
        const body = (await res.json().catch(() => null)) as {
          error?: string;
        } | null;
        setInviteError(body?.error ?? "Invalid invite code");
        return;
      }
      router.refresh();
    } finally {
      setBusy(false);
    }
  }

  async function generateTelegramLink() {
    setLinkError(null);
    setBusy(true);
    try {
      const res = await fetch("/api/v1/telegram/link", { method: "POST" });
      if (!res.ok) {
        setLinkError("Could not generate Telegram link");
        return;
      }
      const data = (await res.json()) as LinkPayload;
      setLinkData(data);
    } finally {
      setBusy(false);
    }
  }

  async function signOut() {
    await authClient.signOut();
    router.push("/login");
    router.refresh();
  }

  return (
    <section
      style={{
        display: "grid",
        gap: "1rem",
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
          gap: "1rem",
        }}
      >
        <div>
          <div style={{ fontSize: "0.85rem", color: "#93a4bd" }}>Signed in</div>
          <div style={{ fontWeight: 600 }}>{email ?? "Authenticated user"}</div>
        </div>
        <button type="button" onClick={signOut} style={secondaryBtn}>
          Sign out
        </button>
      </div>

      {accessStatus === "pending" && (
        <form
          onSubmit={redeemInvite}
          style={{
            display: "grid",
            gap: "0.65rem",
            paddingTop: "0.75rem",
            borderTop: "1px solid #253147",
          }}
        >
          <div style={{ fontSize: "0.92rem", color: "#fbbf24" }}>
            Account pending approval. Enter an invite code or ask the admin to
            approve your account.
          </div>
          <div style={{ display: "flex", gap: "0.5rem" }}>
            <input
              type="text"
              value={inviteCode}
              onChange={(e) => setInviteCode(e.target.value)}
              placeholder="Invite code"
              required
              style={{
                flex: 1,
                padding: "0.55rem 0.75rem",
                borderRadius: "8px",
                border: "1px solid #253147",
                backgroundColor: "#0b0f17",
                color: "#e6edf7",
              }}
            />
            <button type="submit" disabled={busy} style={primaryBtn}>
              Redeem
            </button>
          </div>
          {inviteError && (
            <div style={{ color: "#f87171", fontSize: "0.85rem" }}>
              {inviteError}
            </div>
          )}
        </form>
      )}

      {accessStatus === "revoked" && (
        <div style={{ color: "#f87171", fontSize: "0.92rem" }}>
          Your access has been revoked. Contact the admin if this is an error.
        </div>
      )}

      {accessStatus === "approved" && (
        <div
          style={{
            display: "grid",
            gap: "0.75rem",
            paddingTop: "0.75rem",
            borderTop: "1px solid #253147",
          }}
        >
          <div style={{ fontSize: "0.92rem" }}>
            <strong>Telegram bot:</strong>{" "}
            {telegramLinked ? (
              <span style={{ color: "#22c55e" }}>
                Linked
                {telegramUsername ? ` (@${telegramUsername})` : ""}
              </span>
            ) : (
              <span style={{ color: "#93a4bd" }}>Not linked yet</span>
            )}
          </div>

          <div>
            <button
              type="button"
              disabled={busy}
              onClick={generateTelegramLink}
              style={primaryBtn}
            >
              {telegramLinked ? "Re-link Telegram" : "Link Telegram Bot"}
            </button>
          </div>

          {linkError && (
            <div style={{ color: "#f87171", fontSize: "0.85rem" }}>
              {linkError}
            </div>
          )}

          {linkData && (
            <div
              style={{
                padding: "0.85rem",
                borderRadius: "8px",
                backgroundColor: "#0b0f17",
                border: "1px solid #253147",
                fontSize: "0.88rem",
                display: "grid",
                gap: "0.45rem",
              }}
            >
              {linkData.deepLink && (
                <div>
                  One-click link:{" "}
                  <a
                    href={linkData.deepLink}
                    target="_blank"
                    rel="noreferrer"
                    style={{ color: "#38bdf8" }}
                  >
                    Open Telegram &amp; link account
                  </a>
                </div>
              )}
              <div>
                Fallback command in Telegram:{" "}
                <code>/link {linkData.code}</code>
              </div>
              <div style={{ color: "#93a4bd", fontSize: "0.8rem" }}>
                Expires at {new Date(linkData.expiresAt).toLocaleTimeString()}
              </div>
            </div>
          )}
        </div>
      )}
    </section>
  );
}

const primaryBtn = {
  padding: "0.55rem 0.95rem",
  borderRadius: "8px",
  border: "none",
  backgroundColor: "#38bdf8",
  color: "#0b0f17",
  fontWeight: 600,
  cursor: "pointer",
} as const;

const secondaryBtn = {
  padding: "0.45rem 0.85rem",
  borderRadius: "8px",
  border: "1px solid #253147",
  backgroundColor: "transparent",
  color: "#e6edf7",
  cursor: "pointer",
} as const;
