'use strict';
const db = require('../db');
const { hashPassword, verifyPassword, createSession, destroySession } = require('../auth');
const { sendJson, readJsonBody, publicUser } = require('../util');

// Property category -> which roles are valid for it (the signup tree):
//   Accommodation / Lodges -> buyer | seller | landlord
//   Offices                -> lesser | lessee
//   Stands                 -> buyer | seller
const CATEGORY_ROLES = {
  accommodation: ['buyer', 'seller', 'landlord'],
  lodge: ['buyer', 'seller', 'landlord'],
  office: ['lesser', 'lessee'],
  stand: ['buyer', 'seller'],
};
const VALID_ROLES = ['buyer', 'seller', 'landlord', 'lesser', 'lessee', 'agent', 'admin'];
// Roles that can list property and get lead/message gating.
const LISTER_ROLES = ['seller', 'landlord', 'lesser'];
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

async function register(req, res) {
  const body = await readJsonBody(req);
  const { name, email, phone, password, role, property_category } = body;

  if (!name || !email || !password) {
    return sendJson(res, 400, { error: 'name, email and password are required' });
  }
  if (!EMAIL_RE.test(email)) {
    return sendJson(res, 400, { error: 'Invalid email address' });
  }
  if (password.length < 8) {
    return sendJson(res, 400, { error: 'Password must be at least 8 characters' });
  }

  // Role must be valid, not admin (admins are promoted, not self-registered),
  // and — if a property_category was given — must be one of that category's
  // allowed roles (keeps the signup tree's rules enforced server-side too).
  let finalRole = 'buyer';
  let finalCategory = null;
  if (property_category && CATEGORY_ROLES[property_category]) {
    finalCategory = property_category;
    finalRole = CATEGORY_ROLES[property_category].includes(role) ? role : CATEGORY_ROLES[property_category][0];
  } else if (VALID_ROLES.includes(role) && role !== 'admin') {
    finalRole = role;
  }

  const existing = await db.prepare('SELECT id FROM users WHERE email = ?').get(email.toLowerCase());
  if (existing) {
    return sendJson(res, 409, { error: 'An account with that email already exists' });
  }

  const { hash, salt } = hashPassword(password);
  const info = await db.prepare(
    `INSERT INTO users (name, email, phone, password_hash, password_salt, role, property_category)
     VALUES (?, ?, ?, ?, ?, ?, ?) RETURNING id`
  ).run(name, email.toLowerCase(), phone || null, hash, salt, finalRole, finalCategory);

  const user = await db.prepare('SELECT * FROM users WHERE id = ?').get(info.lastInsertRowid);
  const token = await createSession(user.id);
  sendJson(res, 201, { token, user: publicUser(user) });
}

async function login(req, res) {
  const body = await readJsonBody(req);
  const { email, password } = body;
  if (!email || !password) {
    return sendJson(res, 400, { error: 'email and password are required' });
  }
  const user = await db.prepare('SELECT * FROM users WHERE email = ?').get(email.toLowerCase());
  if (!user || !verifyPassword(password, user.password_salt, user.password_hash)) {
    return sendJson(res, 401, { error: 'Invalid email or password' });
  }
  const token = await createSession(user.id);
  sendJson(res, 200, { token, user: publicUser(user) });
}

async function logout(req, res, ctx) {
  if (ctx.token) await destroySession(ctx.token);
  sendJson(res, 200, { ok: true });
}

async function me(req, res, ctx) {
  if (!ctx.user) return sendJson(res, 401, { error: 'Not authenticated' });
  sendJson(res, 200, { user: publicUser(ctx.user) });
}

module.exports = { register, login, logout, me, VALID_ROLES, LISTER_ROLES, CATEGORY_ROLES };
