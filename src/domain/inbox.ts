export type InboxMessageStatus = "processing" | "processed" | "failed";

export interface InboxMessage {
  id: string;
  telegramUpdateId: number;
  messageId: number;
  status: InboxMessageStatus;
  createdAt: string;
  expiresAt: string;
}
