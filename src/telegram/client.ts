export interface TelegramClient {
  sendMessage(chatId: number, text: string, replyToMessageId?: number): Promise<void>;
}

interface TelegramApiResponse {
  ok: boolean;
  description?: string;
}

/** Minimal Workers-native Telegram Bot API client. */
export function createTelegramClient(
  botToken: string,
  fetchImpl: typeof fetch = fetch,
): TelegramClient {
  return {
    async sendMessage(
      chatId: number,
      text: string,
      replyToMessageId?: number,
    ): Promise<void> {
      const payload: Record<string, unknown> = {
        chat_id: chatId,
        text,
      };
      if (replyToMessageId !== undefined) {
        payload.reply_to_message_id = replyToMessageId;
      }

      const response = await fetchImpl(
        `https://api.telegram.org/bot${botToken}/sendMessage`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload),
        },
      );

      if (!response.ok) {
        throw new Error(`Telegram sendMessage failed with HTTP ${response.status}`);
      }

      const body = (await response.json()) as TelegramApiResponse;
      if (!body.ok) {
        throw new Error("Telegram sendMessage returned ok=false");
      }
    },
  };
}
