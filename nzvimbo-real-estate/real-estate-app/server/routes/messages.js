'use strict';
const db = require('../db');
const { sendJson, readJsonBody } = require('../util');
const credits = require('../credits');

// A thread is locked for `viewerId` when someone else messaged them first
// and they haven't spent a credit to unlock that person's side of it yet.
// Whoever sends the first message always sees their own thread in full —
// the gate only applies to the person being contacted.
async function firstSender(userA, userB) {
  return db.prepare(
    `SELECT sender_id FROM messages
     WHERE (sender_id = ? AND recipient_id = ?) OR (sender_id = ? AND recipient_id = ?)
     ORDER BY created_at ASC, id ASC LIMIT 1`
  ).get(userA, userB, userB, userA);
}
async function isUnlocked(viewerId, counterpartId) {
  return Boolean(await db.prepare(
    'SELECT 1 FROM thread_unlocks WHERE viewer_id = ? AND counterpart_id = ?'
  ).get(viewerId, counterpartId));
}
async function isThreadLocked(viewerId, counterpartId) {
  const first = await firstSender(viewerId, counterpartId);
  if (!first || first.sender_id === viewerId) return false; // no thread yet, or viewer started it
  return !(await isUnlocked(viewerId, counterpartId));
}

// POST /api/messages — send an inquiry about a listing
async function send(req, res, ctx) {
  if (!ctx.user) return sendJson(res, 401, { error: 'Not authenticated' });
  const body = await readJsonBody(req);
  const { listing_id, recipient_id, body: text } = body;
  if (!recipient_id || !text) {
    return sendJson(res, 400, { error: 'recipient_id and body are required' });
  }
  const info = await db.prepare(
    `INSERT INTO messages (listing_id, sender_id, recipient_id, body)
     VALUES (?, ?, ?, ?) RETURNING id`
  ).run(listing_id || null, ctx.user.id, recipient_id, text);
  const row = await db.prepare('SELECT * FROM messages WHERE id = ?').get(info.lastInsertRowid);
  sendJson(res, 201, { message: row });
}

// GET /api/messages/thread/:userId?listing_id=
async function thread(req, res, ctx) {
  if (!ctx.user) return sendJson(res, 401, { error: 'Not authenticated' });
  const otherId = Number(ctx.params.userId);
  const clauses = [
    '((sender_id = ? AND recipient_id = ?) OR (sender_id = ? AND recipient_id = ?))',
  ];
  const params = [ctx.user.id, otherId, otherId, ctx.user.id];
  if (ctx.query.listing_id) {
    clauses.push('listing_id = ?');
    params.push(Number(ctx.query.listing_id));
  }
  const rows = await db.prepare(
    `SELECT * FROM messages WHERE ${clauses.join(' AND ')} ORDER BY created_at ASC, id ASC`
  ).all(...params);

  const locked = await isThreadLocked(ctx.user.id, otherId);
  const messages = rows.map(m => {
    if (locked && m.sender_id !== ctx.user.id) {
      return { id: m.id, sender_id: m.sender_id, recipient_id: m.recipient_id, listing_id: m.listing_id,
        body: null, locked: true, created_at: m.created_at };
    }
    return { ...m, locked: false };
  });
  sendJson(res, 200, { messages, locked, credits: await credits.getBalance(ctx.user.id) });
}

// GET /api/messages/inbox — list conversation partners with last message
async function inbox(req, res, ctx) {
  if (!ctx.user) return sendJson(res, 401, { error: 'Not authenticated' });
  const rows = await db.prepare(
    `SELECT m.*,
       CASE WHEN m.sender_id = ? THEN m.recipient_id ELSE m.sender_id END AS other_user_id
     FROM messages m
     WHERE m.sender_id = ? OR m.recipient_id = ?
     ORDER BY m.created_at DESC, m.id DESC`
  ).all(ctx.user.id, ctx.user.id, ctx.user.id);

  const seen = new Set();
  const conversations = [];
  for (const m of rows) {
    if (seen.has(m.other_user_id)) continue;
    seen.add(m.other_user_id);
    const other = await db.prepare('SELECT id, name, role FROM users WHERE id = ?').get(m.other_user_id);
    const locked = await isThreadLocked(ctx.user.id, m.other_user_id);
    conversations.push({
      with: other,
      locked,
      lastMessage: locked ? { ...m, body: null } : m,
    });
  }
  sendJson(res, 200, { conversations, credits: await credits.getBalance(ctx.user.id) });
}

// POST /api/messages/unlock — spend 1 credit to read a counterpart's side
// of the thread (body: { other_user_id })
async function unlockThread(req, res, ctx) {
  if (!ctx.user) return sendJson(res, 401, { error: 'Not authenticated' });
  const body = await readJsonBody(req);
  const otherId = Number(body.other_user_id);
  if (!otherId) return sendJson(res, 400, { error: 'other_user_id is required' });

  if (!(await isThreadLocked(ctx.user.id, otherId))) {
    return sendJson(res, 200, { ok: true, already_unlocked: true, credits: await credits.getBalance(ctx.user.id) });
  }
  if (!(await credits.spendCredit(ctx.user.id))) {
    return sendJson(res, 402, { error: 'No unlock credits remaining. Buy an unlock pack to continue.', credits: 0 });
  }
  await db.prepare('INSERT INTO thread_unlocks (viewer_id, counterpart_id) VALUES (?, ?) ON CONFLICT (viewer_id, counterpart_id) DO NOTHING')
    .run(ctx.user.id, otherId);
  sendJson(res, 200, { ok: true, credits: await credits.getBalance(ctx.user.id) });
}

module.exports = { send, thread, inbox, unlockThread };
