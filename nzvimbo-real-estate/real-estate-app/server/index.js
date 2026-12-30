'use strict';
const http = require('http');
const fs = require('fs');
const path = require('path');
const url = require('url');

const { getUserFromToken, extractToken } = require('./auth');
const { sendJson } = require('./util');
const db = require('./db');
const config = require('./config');

const authRoutes = require('./routes/auth');
const listingRoutes = require('./routes/listings');
const messageRoutes = require('./routes/messages');
const paymentRoutes = require('./routes/payments');
const favoriteRoutes = require('./routes/favorites');
const adminRoutes = require('./routes/admin');
const uploadRoutes = require('./routes/uploads');
const leadRoutes = require('./routes/leads');
const creditRoutes = require('./routes/credits');

// Optional: on Render's free tier there's no Shell access to run
// scripts/make-admin.js, so setting BOOTSTRAP_ADMIN_EMAIL in the
// Environment tab and redeploying promotes that (already-registered)
// account to admin on startup. Safe to leave set permanently — it's a
// no-op once that account is already an admin.
async function bootstrapAdminFromEnv() {
  const email = process.env.BOOTSTRAP_ADMIN_EMAIL;
  if (!email) return;
  const user = await db.prepare('SELECT * FROM users WHERE email = ?').get(email.toLowerCase());
  if (!user) {
    console.log(`BOOTSTRAP_ADMIN_EMAIL is set to ${email}, but no account with that email exists yet. Sign up on the site first, then restart the service.`);
    return;
  }
  if (user.role !== 'admin') {
    await db.prepare("UPDATE users SET role = 'admin' WHERE id = ?").run(user.id);
    console.log(`${email} promoted to admin via BOOTSTRAP_ADMIN_EMAIL.`);
  }
}

const PORT = process.env.PORT || 3000;
const PUBLIC_DIR = path.join(__dirname, '..', 'public');
const UPLOAD_DIR = path.join(__dirname, '..', 'uploads');

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
};

// --- simple path-pattern router -------------------------------------------
const routes = [];
function route(method, pattern, handler) {
  // turn "/api/listings/:id" into a regex with named groups
  const paramNames = [];
  const regexStr = pattern
    .split('/')
    .map(seg => {
      if (seg.startsWith(':')) {
        paramNames.push(seg.slice(1));
        return '([^/]+)';
      }
      return seg.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    })
    .join('/');
  routes.push({ method, regex: new RegExp(`^${regexStr}$`), paramNames, handler });
}

route('POST', '/api/auth/register', authRoutes.register);
route('POST', '/api/auth/login', authRoutes.login);
route('POST', '/api/auth/logout', authRoutes.logout);
route('GET', '/api/auth/me', authRoutes.me);

route('GET', '/api/listings', listingRoutes.list);
route('POST', '/api/listings', listingRoutes.create);
route('POST', '/api/listings/import', listingRoutes.importExternal);
route('GET', '/api/listings/:id', listingRoutes.getOne);
route('PATCH', '/api/listings/:id', listingRoutes.update);
route('DELETE', '/api/listings/:id', listingRoutes.remove);

route('POST', '/api/messages', messageRoutes.send);
route('GET', '/api/messages/inbox', messageRoutes.inbox);
route('GET', '/api/messages/thread/:userId', messageRoutes.thread);
route('POST', '/api/messages/unlock', messageRoutes.unlockThread);

route('POST', '/api/payments', paymentRoutes.initiate);
route('GET', '/api/payments/mine', paymentRoutes.mine);
route('POST', '/api/payments/:id/webhook', paymentRoutes.webhook);

route('POST', '/api/favorites/:listingId', favoriteRoutes.add);
route('DELETE', '/api/favorites/:listingId', favoriteRoutes.remove);
route('GET', '/api/favorites', favoriteRoutes.mine);

route('POST', '/api/leads', leadRoutes.create);
route('GET', '/api/leads', leadRoutes.mine);
route('POST', '/api/leads/:id/unlock', leadRoutes.unlock);

route('GET', '/api/credits/mine', creditRoutes.mine);

route('GET', '/api/admin/stats', adminRoutes.stats);
route('GET', '/api/admin/users', adminRoutes.listUsers);
route('GET', '/api/admin/payments', adminRoutes.listPayments);
route('PATCH', '/api/admin/payments/:id', adminRoutes.updatePaymentStatus);
route('PATCH', '/api/admin/listings/:id', adminRoutes.moderateListing);

route('POST', '/api/uploads', uploadRoutes.upload);

route('GET', '/api/public-config', async (req, res) => {
  sendJson(res, 200, {
    unlock_pack_size: config.UNLOCK_PACK_SIZE,
    unlock_pack_price: config.UNLOCK_PACK_PRICE,
    unlock_pack_currency: config.UNLOCK_PACK_CURRENCY,
  });
});

// --- static file serving ---------------------------------------------------
function serveStatic(req, res, parsedUrl) {
  let reqPath = decodeURIComponent(parsedUrl.pathname);
  let baseDir = PUBLIC_DIR;

  if (reqPath.startsWith('/uploads/')) {
    baseDir = UPLOAD_DIR;
    reqPath = reqPath.slice('/uploads'.length);
  } else if (reqPath === '/') {
    reqPath = '/index.html';
  }

  const safePath = path.normalize(reqPath).replace(/^(\.\.[/\\])+/, '');
  const fullPath = path.join(baseDir, safePath);

  if (!fullPath.startsWith(baseDir)) {
    return sendJson(res, 403, { error: 'Forbidden' });
  }

  fs.readFile(fullPath, (err, data) => {
    if (err) {
      if (baseDir === PUBLIC_DIR) {
        // SPA fallback: unknown front-end routes serve index.html
        return fs.readFile(path.join(PUBLIC_DIR, 'index.html'), (e2, html) => {
          if (e2) return sendJson(res, 404, { error: 'Not found' });
          res.writeHead(200, { 'Content-Type': MIME['.html'] });
          res.end(html);
        });
      }
      return sendJson(res, 404, { error: 'Not found' });
    }
    const ext = path.extname(fullPath).toLowerCase();
    res.writeHead(200, { 'Content-Type': MIME[ext] || 'application/octet-stream' });
    res.end(data);
  });
}

// --- request handler ---------------------------------------------------
const server = http.createServer(async (req, res) => {
  const parsedUrl = url.parse(req.url, true);

  if (!parsedUrl.pathname.startsWith('/api/')) {
    return serveStatic(req, res, parsedUrl);
  }

  for (const r of routes) {
    if (r.method !== req.method) continue;
    const match = r.regex.exec(parsedUrl.pathname);
    if (!match) continue;

    const params = {};
    r.paramNames.forEach((name, i) => { params[name] = match[i + 1]; });

    const token = extractToken(req);
    const user = await getUserFromToken(token);
    const ctx = { params, query: parsedUrl.query, user, token };

    try {
      await r.handler(req, res, ctx);
    } catch (err) {
      console.error(err);
      if (!res.headersSent) sendJson(res, 500, { error: 'Internal server error' });
    }
    return;
  }

  sendJson(res, 404, { error: 'Not found' });
});

(async () => {
  await db.ready(); // creates tables / runs migrations before serving traffic
  await bootstrapAdminFromEnv();
  server.listen(PORT, () => {
    console.log(`Real estate app server running on http://localhost:${PORT}`);
  });
})().catch(err => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
