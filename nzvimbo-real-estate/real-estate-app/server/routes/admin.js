'use strict';
const db = require('../db');
const { sendJson, publicUser, readJsonBody } = require('../util');
const { grantCreditsOnCompletion } = require('../credits');
const { notifyOwner } = require('../notify');

function requireAdmin(ctx, res) {
  if (!ctx.user || ctx.user.role !== 'admin') {
    sendJson(res, 403, { error: 'Admin only' });
    return false;
  }
  return true;
}

async function stats(req, res, ctx) {
  if (!requireAdmin(ctx, res)) return;
  // Postgres returns COUNT(*) as a string (bigint-safe) — cast to Number for display/arithmetic.
  const users = Number((await db.prepare('SELECT COUNT(*) c FROM users').get()).c);
  const listings = Number((await db.prepare("SELECT COUNT(*) c FROM listings WHERE status != 'removed'").get()).c);
  const pending = Number((await db.prepare("SELECT COUNT(*) c FROM listings WHERE status = 'pending'").get()).c);
  const payments = await db.prepare("SELECT COUNT(*) c, COALESCE(SUM(amount),0) total FROM payments WHERE status = 'completed'").get();
  sendJson(res, 200, {
    users, listings, pending_listings: pending,
    completed_payments: Number(payments.c), completed_payments_total: Number(payments.total),
  });
}

async function listUsers(req, res, ctx) {
  if (!requireAdmin(ctx, res)) return;
  const rows = await db.prepare('SELECT * FROM users ORDER BY created_at DESC').all();
  sendJson(res, 200, { users: rows.map(publicUser) });
}

async function listPayments(req, res, ctx) {
  if (!requireAdmin(ctx, res)) return;
  const rows = await db.prepare('SELECT * FROM payments ORDER BY created_at DESC').all();
  sendJson(res, 200, { payments: rows });
}

async function moderateListing(req, res, ctx) {
  if (!requireAdmin(ctx, res)) return;
  const body = await readJsonBody(req);
  const status = body.status;
  if (!['active', 'pending', 'removed', 'sold', 'rented'].includes(status)) {
    return sendJson(res, 400, { error: 'Invalid status' });
  }
  await db.prepare("UPDATE listings SET status = ?, updated_at = NOW() WHERE id = ?")
    .run(status, ctx.params.id);
  sendJson(res, 200, { ok: true });
}

// PATCH /api/admin/payments/:id — stand-in for a real provider webhook.
// Marking a pending payment 'completed' here grants unlock credits exactly
// the same way a real webhook would (see server/credits.js). This is a
// manual override for testing before you have live payment credentials —
// the README flags that it should be restricted or removed once a real
// webhook is wired in.
async function updatePaymentStatus(req, res, ctx) {
  if (!requireAdmin(ctx, res)) return;
  const body = await readJsonBody(req);
  const status = body.status;
  if (!['completed', 'failed', 'pending'].includes(status)) {
    return sendJson(res, 400, { error: 'status must be one of completed, failed, pending' });
  }
  const payment = await db.prepare('SELECT * FROM payments WHERE id = ?').get(ctx.params.id);
  if (!payment) return sendJson(res, 404, { error: 'Payment not found' });

  const wasAlreadyCompleted = payment.status === 'completed';
  await grantCreditsOnCompletion(payment, status);
  await db.prepare("UPDATE payments SET status = ?, updated_at = NOW() WHERE id = ?")
    .run(status, payment.id);
  const updated = await db.prepare('SELECT * FROM payments WHERE id = ?').get(payment.id);

  if (status === 'completed' && !wasAlreadyCompleted) {
    const payer = await db.prepare('SELECT name, email FROM users WHERE id = ?').get(payment.user_id);
    notifyOwner(
      `✅ Payment manually confirmed: ${payer?.name || 'User #' + payment.user_id} — ` +
      `${payment.currency} ${payment.amount} via ${payment.provider} for ${payment.purpose} (Payment #${payment.id}).`
    ).catch(() => {});
  }
  sendJson(res, 200, { payment: updated });
}

module.exports = { stats, listUsers, listPayments, moderateListing, updatePaymentStatus };
