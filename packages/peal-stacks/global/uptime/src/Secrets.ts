import * as ProtonPass from "@alchemy.run/proton-pass";

/**
 * Where the Uptime stack's alerting credentials are kept: references into
 * the owner's Proton Pass vault "Peal", which Alchemy's Proton Pass
 * provider resolves through `pass-cli` (signed in with `pass-cli login`)
 * into the stack's config and nowhere else. No value here is a secret; a
 * reference names where one is kept (AGENTS.md).
 */
export const ProtonPassSecrets = ProtonPass.SecretReferences({
  references: {
    // Production's alerts and the monitor's own: the Telegram bot and chat,
    // and Slack's incoming webhook to production's alerts channel.
    TELEGRAM_BOT_TOKEN: "pass://Peal/Telegram bot · production/TELEGRAM_BOT_TOKEN",
    TELEGRAM_CHAT_ID: "pass://Peal/Telegram bot · production/TELEGRAM_CHAT_ID",
    SLACK_ALERTS_WEBHOOK_URL: "pass://Peal/Slack alerts · production/SLACK_ALERTS_WEBHOOK_URL",
    // The sandbox's alerts, in its own chat and channel.
    SANDBOX_TELEGRAM_BOT_TOKEN: "pass://Peal/Telegram bot · sandbox/TELEGRAM_BOT_TOKEN",
    SANDBOX_TELEGRAM_CHAT_ID: "pass://Peal/Telegram bot · sandbox/TELEGRAM_CHAT_ID",
    SLACK_SANDBOX_ALERTS_WEBHOOK_URL: "pass://Peal/Slack alerts · sandbox/SLACK_ALERTS_WEBHOOK_URL",
  },
});
