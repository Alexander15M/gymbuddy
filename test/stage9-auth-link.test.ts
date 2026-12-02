import { describe, expect, it } from "vitest";
import { isoWeekRange } from "../src/db/neon/analytics";
import { parseTelegramLinkCommand } from "../src/lib/telegram/processor";

describe("Stage 9 Telegram link parsing & Neon analytics helpers", () => {
  it("parses /start <token> and /link <code> commands", () => {
    expect(parseTelegramLinkCommand("/start abc123def456")).toBe("abc123def456");
    expect(parseTelegramLinkCommand("/start@GymBuddyBot token_99")).toBe(
      "token_99",
    );
    expect(parseTelegramLinkCommand("/link 482910")).toBe("482910");
    expect(parseTelegramLinkCommand("/link@GymBuddyBot 123456")).toBe("123456");
    expect(parseTelegramLinkCommand("/start")).toBeNull();
    expect(parseTelegramLinkCommand("Bench 4x8 80kg")).toBeNull();
  });

  it("computes Monday..Sunday ISO week ranges", () => {
    expect(isoWeekRange("2026-12-02")).toEqual({
      fromDate: "2026-11-30",
      toDate: "2026-12-06",
    });
    expect(isoWeekRange("2026-12-06")).toEqual({
      fromDate: "2026-11-30",
      toDate: "2026-12-06",
    });
  });
});
