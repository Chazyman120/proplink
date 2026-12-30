'use strict';
const db = require('../db');
const { sendJson, readJsonBody } = require('../util');
const credits = require('../credits');
const { notifyOwner } = require('../notify');

function maskName(name) {
  if (!name) return '';
  return name.split(/\s+/).map(part => part[0] + '*'.repeat(Math.max(part.length - 1, 1))).join(' ');
}
function maskPhone(phone) {
  if (!phone) return '';
  const digits = phone.replace(/\D/g, '');
  const tail = digits.slice(-4);
  return '*'.repeat(Math.max(digits.length - 4, 0)) + tail;
}

function present(lead) {
  if (lead.unlocked) {
    return {
      id: lead.id,
      listing_id: lead.listing_id,
      listing_title: lead.listing_title,
      unlocked: true,
      full_name: lead.full_name,
      phone: lead.phone,
      location_text: lead.location_text,
      occupation: lead.occupation,
      next_of_kin_name: lead.next_of_kin_name,
      next_of_kin_phone: lead.next_of_kin_phone,
      created_at: lead.created_at,
    };
  }
  return {
    id: lead.id,
    listing_id: lead.listing_id,
    listing_title: lead.listing_title,
    unlocked: false,
    full_name: maskName(lead.full_name),
    phone: maskPhone(lead.phone),
    location_text: null,
    occupation: null,
    next_of_kin_name: null,
    next_of_kin_phone: null,
    created_at: lead.created_at,
  };
}

// POST /api/leads — a prospective tenant applies for a rental listing
async function create(req, res, ctx) {
  if (!ctx.user) return sendJson(res, 401, { error: 'Not authenticated' });
  const body = await readJsonBody(req);
  const { listing_id, full_name, phone, location_text, occupation, next_of_kin_name, next_of_kin_phone } = body;

  if (!listing_id || !full_name || !phone) {
    return sendJson(res, 400, { error: 'listing_id, full_name and phone are required' });
  }
  const listing = await db.prepare('SELECT * FROM listings WHERE id = ?').get(listing_id);
  if (!listing) return sendJson(res, 404, { error: 'Listing not found' });
  if (!listing.owner_id) {
    return sendJson(res, 400, { error: 'This listing has no internal owner to notify (external listing).' });
  }
  if (listing.owner_id === ctx.user.id) {
    return sendJson(res, 400, { error: "You can't apply to your own listing." });
  }

  const info = await db.prepare(
    `INSERT INTO leads (listing_id, landlord_id, applicant_id, full_name, phone, location_text, occupation, next_of_kin_name, next_of_kin_phone)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?) RETURNING id`
  ).run(listing_id, listing.owner_id, ctx.user.id, full_name, phone, location_text || null, occupation || null,
        next_of_kin_name || null, next_of_kin_phone || null);

  notifyOwner(`📋 New applicant on "${listing.title}" — unlock it in Leads to see who.`).catch(() => {});

  sendJson(res, 201, { ok: true, lead_id: info.lastInsertRowid });
}

// GET /api/leads — landlord's own leads, masked unless unlocked
async function mine(req, res, ctx) {
  if (!ctx.user) return sendJson(res, 401, { error: 'Not authenticated' });
  const rows = await db.prepare(
    `SELECT leads.*, listings.title AS listing_title
     FROM leads JOIN listings ON listings.id = leads.listing_id
     WHERE leads.landlord_id = ?
     ORDER BY leads.created_at DESC`
  ).all(ctx.user.id);
  sendJson(res, 200, { leads: rows.map(present), credits: await credits.getBalance(ctx.user.id) });
}

// POST /api/leads/:id/unlock — spend 1 credit to reveal this applicant
async function unlock(req, res, ctx) {
  if (!ctx.user) return sendJson(res, 401, { error: 'Not authenticated' });
  const lead = await db.prepare('SELECT * FROM leads WHERE id = ?').get(ctx.params.id);
  if (!lead) return sendJson(res, 404, { error: 'Lead not found' });
  if (lead.landlord_id !== ctx.user.id) return sendJson(res, 403, { error: 'Not your lead' });

  if (!lead.unlocked) {
    if (!(await credits.spendCredit(ctx.user.id))) {
      return sendJson(res, 402, { error: 'No unlock credits remaining. Buy an unlock pack to continue.', credits: 0 });
    }
    await db.prepare("UPDATE leads SET unlocked = 1, unlocked_at = NOW() WHERE id = ?").run(lead.id);
  }
  const listingTitle = (await db.prepare('SELECT title FROM listings WHERE id = ?').get(lead.listing_id))?.title;
  const updated = await db.prepare('SELECT * FROM leads WHERE id = ?').get(lead.id);
  sendJson(res, 200, {
    lead: present({ ...updated, listing_title: listingTitle }),
    credits: await credits.getBalance(ctx.user.id),
  });
}

module.exports = { create, mine, unlock };
