'use strict';
/**
 * Unlock-credit logic shared by payments, leads, and message gating.
 *
 * One credit pool per user. A completed `unlock_pack` payment tops it up by
 * UNLOCK_PACK_SIZE. Spending a credit unlocks one tenant's contact details
 * (leads) or one counterpart's side of a message thread (thread_unlocks) —
 * whichever the caller is paying to reveal.
 */
const db = require('./db');
const config = require('./config');

// Call whenever a payment's status is being set. Grants credits exactly once,
// at the transition into 'completed' — never on repeat calls for a payment
// that was already completed, so re-sending a webhook can't double-grant.
async function grantCreditsOnCompletion(payment, newStatus) {
  if (newStatus !== 'completed') return;
  if (payment.status === 'completed') return; // already granted
  if (payment.purpose !== 'unlock_pack') return;
  await db.prepare('UPDATE users SET unlock_credits = unlock_credits + ? WHERE id = ?')
    .run(config.UNLOCK_PACK_SIZE, payment.user_id);
}

async function getBalance(userId) {
  const row = await db.prepare('SELECT unlock_credits FROM users WHERE id = ?').get(userId);
  return row ? row.unlock_credits : 0;
}

// Atomically spends 1 credit if the user has one. Returns true if spent.
async function spendCredit(userId) {
  const info = await db.prepare(
    'UPDATE users SET unlock_credits = unlock_credits - 1 WHERE id = ? AND unlock_credits > 0'
  ).run(userId);
  return info.changes > 0;
}

module.exports = { grantCreditsOnCompletion, getBalance, spendCredit };
