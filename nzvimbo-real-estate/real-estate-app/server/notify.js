'use strict';
/**
 * Sends Norman (the site owner) a notification — e.g. "someone paid" —
 * via Telegram if configured, or just logs it otherwise so nothing is lost.
 *
 * To enable real Telegram notifications:
 *   1. Message @BotFather on Telegram, send /newbot, follow the prompts —
 *      you get a bot token like 123456:ABC-DEF...
 *   2. Message your new bot anything (so it can see your chat), then open
 *      https://api.telegram.org/bot<token>/getUpdates in a browser — your
 *      chat id is the number in "chat":{"id": ...}
 *   3. In Render → Environment, set TELEGRAM_BOT_TOKEN and TELEGRAM_CHAT_ID.
 * No code change needed — this picks them up automatically.
 */
async function notifyOwner(message) {
  const token = process.env.TELEGRAM_BOT_TOKEN;
  const chatId = process.env.TELEGRAM_CHAT_ID;

  if (!token || !chatId) {
    console.log(`[notify] (Telegram not configured) ${message}`);
    return { sent: false, reason: 'not_configured' };
  }

  try {
    const resp = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ chat_id: chatId, text: message }),
    });
    if (!resp.ok) {
      const text = await resp.text().catch(() => '');
      console.error(`[notify] Telegram send failed (${resp.status}): ${text}`);
      return { sent: false, reason: 'telegram_error' };
    }
    return { sent: true };
  } catch (err) {
    console.error('[notify] Telegram send threw:', err.message);
    return { sent: false, reason: 'network_error' };
  }
}

module.exports = { notifyOwner };
