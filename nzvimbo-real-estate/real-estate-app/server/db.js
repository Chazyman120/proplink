'use strict';
/**
 * Database layer — Postgres (via `pg`), so data survives deploys/restarts.
 *
 * Needs DATABASE_URL set to a Postgres connection string — e.g. from Neon
 * (neon.tech, free forever, no expiration) or Render's own Postgres (free
 * for 30 days, then needs upgrading or re-creating — see README for why
 * Neon is recommended for a free, permanent option).
 *
 * This module keeps the same call shape the rest of the app already uses
 * (db.prepare(sql).get/.all/.run(...params)), but every call is now async —
 * callers must `await` it. '?' placeholders are translated to Postgres's
 * $1, $2... automatically.
 */
const { Pool } = require('pg');

const connectionString = process.env.DATABASE_URL;
if (!connectionString) {
  console.error(
    'DATABASE_URL is not set. Create a free Postgres database (e.g. at neon.tech), ' +
    'then set DATABASE_URL to its connection string in Render\'s Environment tab and redeploy.'
  );
}

const isLocal = connectionString && /localhost|127\.0\.0\.1/.test(connectionString);
const pool = new Pool({
  connectionString,
  ssl: isLocal ? false : { rejectUnauthorized: false },
});

pool.on('error', err => {
  // A dropped idle connection shouldn't crash the whole server.
  console.error('Unexpected Postgres pool error:', err.message);
});

function toPgSql(sql) {
  let i = 0;
  return sql.replace(/\?/g, () => `$${++i}`);
}

function prepare(sql) {
  const pgSql = toPgSql(sql);
  return {
    async get(...params) {
      const res = await pool.query(pgSql, params);
      return res.rows[0];
    },
    async all(...params) {
      const res = await pool.query(pgSql, params);
      return res.rows;
    },
    async run(...params) {
      const res = await pool.query(pgSql, params);
      const first = res.rows[0];
      return {
        changes: res.rowCount,
        lastInsertRowid: first ? first.id : undefined,
      };
    },
  };
}

async function exec(sql) {
  await pool.query(sql);
}

const SCHEMA = `
  CREATE TABLE IF NOT EXISTS users (
    id            SERIAL PRIMARY KEY,
    name          TEXT NOT NULL,
    email         TEXT UNIQUE NOT NULL,
    phone         TEXT,
    password_hash TEXT NOT NULL,
    password_salt TEXT NOT NULL,
    role          TEXT NOT NULL DEFAULT 'buyer', -- buyer | seller | landlord | lesser | lessee | agent | admin
    property_category TEXT, -- accommodation | office | stand | lodge (what portal they signed up for)
    unlock_credits INTEGER NOT NULL DEFAULT 0,
    created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW()
  );

  CREATE TABLE IF NOT EXISTS sessions (
    token      TEXT PRIMARY KEY,
    user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    expires_at TIMESTAMPTZ NOT NULL
  );

  CREATE TABLE IF NOT EXISTS listings (
    id               SERIAL PRIMARY KEY,
    owner_id         INTEGER REFERENCES users(id) ON DELETE SET NULL,
    title            TEXT NOT NULL,
    description      TEXT,
    listing_type     TEXT NOT NULL,          -- sale | rent
    price_tier       TEXT NOT NULL DEFAULT 'low_cost', -- low_cost | mid_range | high_cost
    property_type    TEXT NOT NULL DEFAULT 'house', -- house | office | stand | lodge
    price            REAL NOT NULL,
    currency         TEXT NOT NULL DEFAULT 'USD',
    location_text    TEXT,
    city             TEXT,
    lat              REAL,
    lng              REAL,
    bedrooms         INTEGER,
    bathrooms        INTEGER,
    size_sqm         REAL,
    images           TEXT DEFAULT '[]',      -- JSON array of filenames/urls
    status           TEXT NOT NULL DEFAULT 'active', -- active | pending | sold | rented | removed
    source           TEXT NOT NULL DEFAULT 'internal', -- internal | external
    external_source  TEXT,
    external_url     TEXT,
    created_at       TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at       TIMESTAMPTZ NOT NULL DEFAULT NOW()
  );

  CREATE INDEX IF NOT EXISTS idx_listings_status ON listings(status);
  CREATE INDEX IF NOT EXISTS idx_listings_type_tier ON listings(listing_type, price_tier);
  CREATE INDEX IF NOT EXISTS idx_listings_city ON listings(city);

  CREATE TABLE IF NOT EXISTS messages (
    id           SERIAL PRIMARY KEY,
    listing_id   INTEGER REFERENCES listings(id) ON DELETE CASCADE,
    sender_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    recipient_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    body         TEXT NOT NULL,
    read_at      TIMESTAMPTZ,
    created_at   TIMESTAMPTZ NOT NULL DEFAULT NOW()
  );

  CREATE TABLE IF NOT EXISTS payments (
    id            SERIAL PRIMARY KEY,
    user_id       INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    listing_id    INTEGER REFERENCES listings(id) ON DELETE SET NULL,
    provider      TEXT NOT NULL,
    purpose       TEXT NOT NULL,
    amount        REAL NOT NULL,
    currency      TEXT NOT NULL DEFAULT 'USD',
    status        TEXT NOT NULL DEFAULT 'pending',
    provider_ref  TEXT,
    created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at    TIMESTAMPTZ NOT NULL DEFAULT NOW()
  );

  CREATE TABLE IF NOT EXISTS favorites (
    user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    listing_id INTEGER NOT NULL REFERENCES listings(id) ON DELETE CASCADE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    PRIMARY KEY (user_id, listing_id)
  );

  CREATE TABLE IF NOT EXISTS leads (
    id                SERIAL PRIMARY KEY,
    listing_id        INTEGER NOT NULL REFERENCES listings(id) ON DELETE CASCADE,
    landlord_id       INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    applicant_id      INTEGER REFERENCES users(id) ON DELETE SET NULL,
    full_name         TEXT NOT NULL,
    phone             TEXT NOT NULL,
    location_text     TEXT,
    occupation        TEXT,
    next_of_kin_name  TEXT,
    next_of_kin_phone TEXT,
    unlocked          INTEGER NOT NULL DEFAULT 0,
    unlocked_at       TIMESTAMPTZ,
    created_at        TIMESTAMPTZ NOT NULL DEFAULT NOW()
  );
  CREATE INDEX IF NOT EXISTS idx_leads_landlord ON leads(landlord_id);

  CREATE TABLE IF NOT EXISTS thread_unlocks (
    id             SERIAL PRIMARY KEY,
    viewer_id      INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    counterpart_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    created_at     TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE(viewer_id, counterpart_id)
  );
`;

let readyPromise = null;
async function ready() {
  if (!readyPromise) {
    readyPromise = (async () => {
      await exec(SCHEMA);
      // Idempotent column migrations — safe to run on every boot.
      await exec("ALTER TABLE users ADD COLUMN IF NOT EXISTS unlock_credits INTEGER NOT NULL DEFAULT 0");
      await exec("ALTER TABLE users ADD COLUMN IF NOT EXISTS property_category TEXT");
      await exec("ALTER TABLE listings ADD COLUMN IF NOT EXISTS property_type TEXT NOT NULL DEFAULT 'house'");
    })();
  }
  return readyPromise;
}

module.exports = { prepare, exec, pool, ready };
