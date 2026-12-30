'use strict';
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { sendJson, readJsonBody } = require('../util');

const UPLOAD_DIR = path.join(__dirname, '..', '..', 'uploads');
const ALLOWED = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' };
const MAX_BYTES = 8 * 1024 * 1024; // 8MB per image

// POST /api/uploads — body: { dataUrl: "data:image/jpeg;base64,...." }
// Accepts base64 image data (simplest reliable upload path with zero
// external dependencies — no multipart parser library needed).
async function upload(req, res, ctx) {
  if (!ctx.user) return sendJson(res, 401, { error: 'Not authenticated' });
  const body = await readJsonBody(req);
  const dataUrl = body.dataUrl;
  if (typeof dataUrl !== 'string' || !dataUrl.startsWith('data:')) {
    return sendJson(res, 400, { error: 'dataUrl must be a data: URL' });
  }
  const match = dataUrl.match(/^data:([^;]+);base64,(.+)$/s);
  if (!match) return sendJson(res, 400, { error: 'Malformed data URL' });
  const [, mime, b64] = match;
  const ext = ALLOWED[mime];
  if (!ext) return sendJson(res, 400, { error: 'Only JPEG, PNG and WEBP images are allowed' });

  const buf = Buffer.from(b64, 'base64');
  if (buf.length > MAX_BYTES) return sendJson(res, 400, { error: 'Image too large (max 8MB)' });

  if (!fs.existsSync(UPLOAD_DIR)) fs.mkdirSync(UPLOAD_DIR, { recursive: true });
  const filename = `${Date.now()}_${crypto.randomBytes(6).toString('hex')}.${ext}`;
  fs.writeFileSync(path.join(UPLOAD_DIR, filename), buf);

  sendJson(res, 201, { filename, url: `/uploads/${filename}` });
}

module.exports = { upload };
