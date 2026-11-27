export interface SendMessageResult {
  messageId: number | null;
}

export interface TelegramClient {
  sendMessage(
    chatId: number,
    text: string,
    replyToMessageId?: number,
  ): Promise<SendMessageResult | void>;
}

interface TelegramApiResponse {
  ok: boolean;
  result?: {
    message_id?: number;
  };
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
    ): Promise<SendMessageResult> {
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

      return { messageId: body.result?.message_id ?? null };
    },
  };
}
