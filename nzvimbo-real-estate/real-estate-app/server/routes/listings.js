'use strict';
const db = require('../db');
const { sendJson, readJsonBody } = require('../util');
const { LISTER_ROLES } = require('./auth');

const LISTING_TYPES = ['sale', 'rent'];
const PRICE_TIERS = ['low_cost', 'mid_range', 'high_cost'];
const PROPERTY_TYPES = ['house', 'office', 'stand', 'lodge'];

function parseListing(row) {
  return { ...row, images: JSON.parse(row.images || '[]') };
}

// GET /api/listings?type=&tier=&city=&minPrice=&maxPrice=&bedrooms=&q=&page=&pageSize=
async function list(req, res, ctx) {
  const { query } = ctx;
  const clauses = ["status != 'removed'"];
  const params = [];

  if (query.type && LISTING_TYPES.includes(query.type)) {
    clauses.push('listing_type = ?');
    params.push(query.type);
  }
  if (query.tier && PRICE_TIERS.includes(query.tier)) {
    clauses.push('price_tier = ?');
    params.push(query.tier);
  }
  if (query.city) {
    clauses.push('city ILIKE ?');
    params.push(`%${query.city}%`);
  }
  if (query.minPrice) {
    clauses.push('price >= ?');
    params.push(Number(query.minPrice));
  }
  if (query.maxPrice) {
    clauses.push('price <= ?');
    params.push(Number(query.maxPrice));
  }
  if (query.bedrooms) {
    clauses.push('bedrooms >= ?');
    params.push(Number(query.bedrooms));
  }
  if (query.q) {
    clauses.push('(title ILIKE ? OR description ILIKE ?)');
    params.push(`%${query.q}%`, `%${query.q}%`);
  }
  if (query.source) {
    clauses.push('source = ?');
    params.push(query.source);
  }
  if (query.property_type && PROPERTY_TYPES.includes(query.property_type)) {
    clauses.push('property_type = ?');
    params.push(query.property_type);
  }

  const page = Math.max(1, Number(query.page) || 1);
  const pageSize = Math.min(50, Number(query.pageSize) || 20);
  const offset = (page - 1) * pageSize;

  const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
  const total = (await db.prepare(`SELECT COUNT(*) AS c FROM listings ${where}`).get(...params)).c;
  const rows = await db.prepare(
    `SELECT * FROM listings ${where} ORDER BY created_at DESC LIMIT ? OFFSET ?`
  ).all(...params, pageSize, offset);

  sendJson(res, 200, {
    results: rows.map(parseListing),
    page,
    pageSize,
    total: Number(total),
    totalPages: Math.ceil(Number(total) / pageSize),
  });
}

async function getOne(req, res, ctx) {
  const row = await db.prepare('SELECT * FROM listings WHERE id = ?').get(ctx.params.id);
  if (!row) return sendJson(res, 404, { error: 'Listing not found' });
  sendJson(res, 200, { listing: parseListing(row) });
}

async function create(req, res, ctx) {
  if (!ctx.user) return sendJson(res, 401, { error: 'Not authenticated' });
  if (!LISTER_ROLES.includes(ctx.user.role) && ctx.user.role !== 'admin') {
    return sendJson(res, 403, {
      error: 'Only landlords, sellers or office lessers can post listings. ' +
             'Buyers, lessees and tenants can message listers but not list property themselves.',
    });
  }
  const body = await readJsonBody(req);
  const {
    title, description, listing_type, price_tier, property_type, price, currency,
    location_text, city, lat, lng, bedrooms, bathrooms, size_sqm, images,
  } = body;

  if (!title || !listing_type || price == null) {
    return sendJson(res, 400, { error: 'title, listing_type and price are required' });
  }
  if (!LISTING_TYPES.includes(listing_type)) {
    return sendJson(res, 400, { error: `listing_type must be one of ${LISTING_TYPES.join(', ')}` });
  }
  const tier = PRICE_TIERS.includes(price_tier) ? price_tier : 'low_cost';
  const propType = PROPERTY_TYPES.includes(property_type) ? property_type : 'house';

  const info = await db.prepare(
    `INSERT INTO listings
      (owner_id, title, description, listing_type, price_tier, property_type, price, currency,
       location_text, city, lat, lng, bedrooms, bathrooms, size_sqm, images, source)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'internal') RETURNING id`
  ).run(
    ctx.user.id, title, description || null, listing_type, tier, propType, Number(price),
    currency || 'USD', location_text || null, city || null,
    lat != null ? Number(lat) : null, lng != null ? Number(lng) : null,
    bedrooms != null ? Number(bedrooms) : null, bathrooms != null ? Number(bathrooms) : null,
    size_sqm != null ? Number(size_sqm) : null, JSON.stringify(images || [])
  );

  const row = await db.prepare('SELECT * FROM listings WHERE id = ?').get(info.lastInsertRowid);
  sendJson(res, 201, { listing: parseListing(row) });
}

async function update(req, res, ctx) {
  if (!ctx.user) return sendJson(res, 401, { error: 'Not authenticated' });
  const existing = await db.prepare('SELECT * FROM listings WHERE id = ?').get(ctx.params.id);
  if (!existing) return sendJson(res, 404, { error: 'Listing not found' });
  if (existing.owner_id !== ctx.user.id && ctx.user.role !== 'admin') {
    return sendJson(res, 403, { error: 'Not allowed to edit this listing' });
  }

  const body = await readJsonBody(req);
  const fields = [
    'title', 'description', 'listing_type', 'price_tier', 'property_type', 'price', 'currency',
    'location_text', 'city', 'lat', 'lng', 'bedrooms', 'bathrooms', 'size_sqm',
    'images', 'status',
  ];
  const sets = [];
  const params = [];
  for (const f of fields) {
    if (body[f] !== undefined) {
      sets.push(`${f} = ?`);
      params.push(f === 'images' ? JSON.stringify(body[f]) : body[f]);
    }
  }
  if (!sets.length) return sendJson(res, 400, { error: 'No fields to update' });
  sets.push("updated_at = NOW()");
  params.push(ctx.params.id);

  await db.prepare(`UPDATE listings SET ${sets.join(', ')} WHERE id = ?`).run(...params);
  const row = await db.prepare('SELECT * FROM listings WHERE id = ?').get(ctx.params.id);
  sendJson(res, 200, { listing: parseListing(row) });
}

async function remove(req, res, ctx) {
  if (!ctx.user) return sendJson(res, 401, { error: 'Not authenticated' });
  const existing = await db.prepare('SELECT * FROM listings WHERE id = ?').get(ctx.params.id);
  if (!existing) return sendJson(res, 404, { error: 'Listing not found' });
  if (existing.owner_id !== ctx.user.id && ctx.user.role !== 'admin') {
    return sendJson(res, 403, { error: 'Not allowed to delete this listing' });
  }
  await db.prepare("UPDATE listings SET status = 'removed' WHERE id = ?").run(ctx.params.id);
  sendJson(res, 200, { ok: true });
}

// POST /api/listings/import — bring in a listing from an external marketplace
// (meant to be called by a sync job once you have an official API/partnership;
// see server/external-import.js for how to wire a real feed in)
async function importExternal(req, res, ctx) {
  if (!ctx.user || ctx.user.role !== 'admin') {
    return sendJson(res, 403, { error: 'Admin only' });
  }
  const body = await readJsonBody(req);
  const {
    title, description, listing_type, price_tier, property_type, price, currency,
    location_text, city, lat, lng, bedrooms, bathrooms, size_sqm, images,
    external_source, external_url,
  } = body;

  if (!title || !listing_type || price == null || !external_source || !external_url) {
    return sendJson(res, 400, {
      error: 'title, listing_type, price, external_source and external_url are required',
    });
  }

  const info = await db.prepare(
    `INSERT INTO listings
      (owner_id, title, description, listing_type, price_tier, property_type, price, currency,
       location_text, city, lat, lng, bedrooms, bathrooms, size_sqm, images,
       source, external_source, external_url)
     VALUES (NULL, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'external', ?, ?) RETURNING id`
  ).run(
    title, description || null, listing_type,
    PRICE_TIERS.includes(price_tier) ? price_tier : 'low_cost',
    PROPERTY_TYPES.includes(property_type) ? property_type : 'house', Number(price),
    currency || 'USD', location_text || null, city || null,
    lat != null ? Number(lat) : null, lng != null ? Number(lng) : null,
    bedrooms != null ? Number(bedrooms) : null, bathrooms != null ? Number(bathrooms) : null,
    size_sqm != null ? Number(size_sqm) : null, JSON.stringify(images || []),
    external_source, external_url
  );

  const row = await db.prepare('SELECT * FROM listings WHERE id = ?').get(info.lastInsertRowid);
  sendJson(res, 201, { listing: parseListing(row) });
}

module.exports = { list, getOne, create, update, remove, importExternal };
