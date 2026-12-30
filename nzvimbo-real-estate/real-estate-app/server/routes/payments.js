'use strict';
const db = require('../db');
const { sendJson, readJsonBody } = require('../util');
const { PROVIDERS } = require('../payments/providers');
const config = require('../config');
const { grantCreditsOnCompletion } = require('../credits');
const { notifyOwner } = require('../notify');

const PURPOSES = ['listing_fee', 'deposit', 'full_payment', 'unlock_pack'];

// POST /api/payments — initiate a payment
async function initiate(req, res, ctx) {
  if (!ctx.user) return sendJson(res, 401, { error: 'Not authenticated' });
  const body = await readJsonBody(req);
  const { provider, purpose } = body;
  let { amount, currency, listing_id } = body;

  if (!PROVIDERS[provider]) {
    return sendJson(res, 400, { error: `provider must be one of ${Object.keys(PROVIDERS).join(', ')}` });
  }
  if (!PURPOSES.includes(purpose)) {
    return sendJson(res, 400, { error: `purpose must be one of ${PURPOSES.join(', ')}` });
  }
  // Unlock packs are a fixed price set server-side — never trust a client-
  // supplied amount for these, or a landlord could buy credits for $0.01.
  if (purpose === 'unlock_pack') {
    amount = config.UNLOCK_PACK_PRICE;
    currency = config.UNLOCK_PACK_CURRENCY;
  }
  if (!amount || amount <= 0) {
    return sendJson(res, 400, { error: 'amount must be a positive number' });
  }

  const info = await db.prepare(
    `INSERT INTO payments (user_id, listing_id, provider, purpose, amount, currency, status)
     VALUES (?, ?, ?, ?, ?, ?, 'pending') RETURNING id`
  ).run(ctx.user.id, listing_id || null, provider, purpose, Number(amount), currency || 'USD');

  const paymentRow = await db.prepare('SELECT * FROM payments WHERE id = ?').get(info.lastInsertRowid);

  let result;
  try {
    result = await PROVIDERS[provider].initiate(paymentRow);
  } catch (err) {
    await db.prepare("UPDATE payments SET status = 'failed', updated_at = NOW() WHERE id = ?")
      .run(paymentRow.id);
    return sendJson(res, 502, { error: err.message, payment: { ...paymentRow, status: 'failed' } });
  }

  await db.prepare(
    `UPDATE payments SET status = ?, provider_ref = ?, updated_at = NOW() WHERE id = ?`
  ).run(result.status, result.provider_ref || null, paymentRow.id);

  const updated = await db.prepare('SELECT * FROM payments WHERE id = ?').get(paymentRow.id);

  // Fire-and-forget notification to the site owner that a payment was
  // started (not yet confirmed) — see server/notify.js.
  notifyOwner(
    `💳 Payment started: ${ctx.user.name} (${ctx.user.email}) initiated ${updated.currency} ${updated.amount} ` +
    `via ${updated.provider} for ${updated.purpose} (Payment #${updated.id}). Awaiting confirmation.`
  ).catch(() => {});

  sendJson(res, 201, { payment: updated, note: result.note || null });
}

// GET /api/payments/mine
async function mine(req, res, ctx) {
  if (!ctx.user) return sendJson(res, 401, { error: 'Not authenticated' });
  const rows = await db.prepare('SELECT * FROM payments WHERE user_id = ? ORDER BY created_at DESC')
    .all(ctx.user.id);
  sendJson(res, 200, { payments: rows });
}

// POST /api/payments/:id/webhook — where a real provider would notify you of
// completion. Wire your provider's webhook signature verification here before
// trusting the payload in production.
async function webhook(req, res, ctx) {
  const body = await readJsonBody(req);
  const payment = await db.prepare('SELECT * FROM payments WHERE id = ?').get(ctx.params.id);
  if (!payment) return sendJson(res, 404, { error: 'Payment not found' });

  const status = ['completed', 'failed', 'pending'].includes(body.status) ? body.status : payment.status;
  await grantCreditsOnCompletion(payment, status);
  await db.prepare("UPDATE payments SET status = ?, updated_at = NOW() WHERE id = ?")
    .run(status, payment.id);

  if (status === 'completed' && payment.status !== 'completed') {
    const payer = await db.prepare('SELECT name, email FROM users WHERE id = ?').get(payment.user_id);
    notifyOwner(
      `✅ Payment confirmed: ${payer?.name || 'User #' + payment.user_id} paid ${payment.currency} ${payment.amount} ` +
      `via ${payment.provider} for ${payment.purpose} (Payment #${payment.id}).`
    ).catch(() => {});
  }
  sendJson(res, 200, { ok: true });
}

module.exports = { initiate, mine, webhook };
