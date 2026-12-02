import type { Metadata } from "next";
import type { ReactNode } from "react";

export const metadata: Metadata = {
  title: "Gym Agent — Companion",
  description:
    "Data-backed workout tracker, lift projections, and Telegram gym companion.",
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <body
        style={{
          margin: 0,
          fontFamily:
            "-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif",
          backgroundColor: "#0b0f17",
          color: "#e6edf7",
        }}
      >
        {children}
      </body>
    </html>
  );
}
