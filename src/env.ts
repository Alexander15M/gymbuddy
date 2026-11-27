interface AppSecrets {
  /** Secret required by private API endpoints. Set with `wrangler secret put API_KEY`. */
  API_KEY: string;
  /** Telegram Bot API token from BotFather. Set with `wrangler secret put TELEGRAM_BOT_TOKEN`. */
  TELEGRAM_BOT_TOKEN: string;
  /** Secret token checked against `X-Telegram-Bot-Api-Secret-Token`. */
  TELEGRAM_WEBHOOK_SECRET: string;
  /** Numeric Telegram user ID permitted to send messages to the bot. */
  TELEGRAM_ALLOWED_USER_ID: string;
}

interface Env extends AppSecrets {}

declare namespace Cloudflare {
  interface Env extends AppSecrets {}
}
