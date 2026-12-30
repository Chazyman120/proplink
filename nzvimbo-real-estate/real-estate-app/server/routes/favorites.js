'use strict';
const db = require('../db');
const { sendJson } = require('../util');

async function add(req, res, ctx) {
  if (!ctx.user) return sendJson(res, 401, { error: 'Not authenticated' });
  const listingId = Number(ctx.params.listingId);
  await db.prepare('INSERT INTO favorites (user_id, listing_id) VALUES (?, ?) ON CONFLICT (user_id, listing_id) DO NOTHING')
    .run(ctx.user.id, listingId);
  sendJson(res, 200, { ok: true });
}

async function remove(req, res, ctx) {
  if (!ctx.user) return sendJson(res, 401, { error: 'Not authenticated' });
  const listingId = Number(ctx.params.listingId);
  await db.prepare('DELETE FROM favorites WHERE user_id = ? AND listing_id = ?')
    .run(ctx.user.id, listingId);
  sendJson(res, 200, { ok: true });
}

async function mine(req, res, ctx) {
  if (!ctx.user) return sendJson(res, 401, { error: 'Not authenticated' });
  const rows = await db.prepare(
    `SELECT l.* FROM favorites f JOIN listings l ON l.id = f.listing_id
     WHERE f.user_id = ? ORDER BY f.created_at DESC`
  ).all(ctx.user.id);
  sendJson(res, 200, { favorites: rows.map(r => ({ ...r, images: JSON.parse(r.images || '[]') })) });
}

module.exports = { add, remove, mine };
