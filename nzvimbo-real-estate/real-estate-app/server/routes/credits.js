'use strict';
const { sendJson } = require('../util');
const credits = require('../credits');

// GET /api/credits/mine
async function mine(req, res, ctx) {
  if (!ctx.user) return sendJson(res, 401, { error: 'Not authenticated' });
  sendJson(res, 200, { credits: await credits.getBalance(ctx.user.id) });
}

module.exports = { mine };
