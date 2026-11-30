interface AppSecrets {
  /** Secret required by private API endpoints. Set with `wrangler secret put API_KEY`. */
  API_KEY: string;
  /** Telegram Bot API token from BotFather. Set with `wrangler secret put TELEGRAM_BOT_TOKEN`. */
  TELEGRAM_BOT_TOKEN: string;
  /** Secret token checked against `X-Telegram-Bot-Api-Secret-Token`. */
  TELEGRAM_WEBHOOK_SECRET: string;
  /** Numeric Telegram user ID permitted to send messages to the bot. */
  TELEGRAM_ALLOWED_USER_ID: string;
  /** OpenRouter API key for LLM workout extraction. Set with `wrangler secret put OPENROUTER_API_KEY`. */
  OPENROUTER_API_KEY: string;
  /** Optional OpenRouter model slug override (defaults to deepseek/deepseek-chat). */
  LLM_MODEL?: string;
  /** Toggle weekly Telegram summary cron ("true" | "false", default "true"). */
  WEEKLY_SUMMARY_ENABLED?: string;
  /** UTC hour offset for weekly summary date calculation (e.g. "-4" for UTC-4). */
  WEEKLY_SUMMARY_TIMEZONE_OFFSET?: string;
}

interface Env extends AppSecrets {}

declare namespace Cloudflare {
  interface Env extends AppSecrets {}
}
