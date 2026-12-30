# Proplink — Real Estate Marketplace
_Powered by Chazyman_

A full-stack web app for Accommodation, Offices, Stands and Lodges — budget
through high-end — with lead/message gating behind paid unlock credits,
favorites, payments and an admin panel. Works as a responsive site on phones,
tablets and desktops from one codebase.

(Internally the Render service and repo are still named "nzvimbo-real-estate"
to avoid changing your live URL — only the on-site branding changed to Proplink.)

## Signup: category → role tree

New accounts pick a property category first, which determines the roles on
offer — matching who's allowed to list property vs. who can only message:

| Category                | Roles offered                              |
|--------------------------|--------------------------------------------|
| Accommodation            | Buyer, Seller, **Landlord**                 |
| Lodges                   | Buyer, Seller, **Landlord**                 |
| Offices                  | **Lesser** (leases out), Lessee (rents)     |
| Stands                   | Buyer, **Seller**                           |

**Lister roles** (bold above — seller, landlord, lesser) are the only ones
who can post listings. Their inbox shows *that* a message/lead arrived but
masks who it's from and what it says until they spend an unlock credit.

**Client roles** (buyer, lessee, and tenants applying via the Leads form)
can only message listers and reply — no listing creation, no Leads/Payments
pages, and they always see their own conversations in full (never gated —
only the person being contacted pays to unlock).

Both the signup form and the server enforce this (a client role gets a 403
if they try to POST a listing directly, not just a hidden button).

## ⚠️ Set DATABASE_URL before anything else

**Without a database connection string, every account, listing, lead and
payment is wiped every time the server restarts or redeploys.** This is the
single most important setup step. See "Persistent database (do this first)"
below.

## Running it locally

```bash
cd real-estate-app
npm install        # installs the one dependency: pg (Postgres driver)
export DATABASE_URL=postgres://user:pass@host:5432/dbname
npm start
# or, for auto-restart on file changes during development:
npm run dev
```

Then open **http://localhost:3000**.

To make your first admin account:
1. Register normally through the site (Sign up).
2. Run: `DATABASE_URL=... npm run make-admin -- you@example.com`
3. Log out and back in — you'll now see the **Admin** link in the nav.

On Render's free tier (no Shell access), set `BOOTSTRAP_ADMIN_EMAIL` to an
already-registered email in the Environment tab instead — it self-promotes
that account to admin on every boot.

## Persistent database (do this first)

The app needs a Postgres connection string in `DATABASE_URL`. Two options:

**Option A — Neon (recommended: free forever, no expiration)**
1. Sign up at https://neon.tech (no credit card).
2. Create a project — it gives you a connection string immediately, like
   `postgres://user:pass@ep-xxx.neon.tech/neondb?sslmode=require`.
3. In Render → your service → **Environment** tab, set `DATABASE_URL` to
   that string, then **Manual Deploy → Deploy latest commit**.

**Option B — Render's own free Postgres**
Works the same way, but Render's free Postgres **expires 30 days after
creation** (14-day grace period to upgrade before it's deleted) — fine for a
short test, not for anything you want to keep without eventually paying
~$6–7/month for a paid instance. Neon has no such expiration on its free tier,
which is why it's the default recommendation here.

Either way, the app creates its own tables automatically on first boot —
nothing to run by hand.

## What's implemented

- **Accounts & roles**: buyer, seller, landlord, agent, admin. Sessions via
  bearer tokens (scrypt password hashing, no plaintext anywhere). Credentials
  and sessions live in Postgres, so they survive deploys (see above).
- **Listings**: house or office, for sale or rent, budget/mid-range/high-end
  tiers, photo upload, search & filter by city, price, bedrooms, type.
- **Leads (pay-to-unlock tenant applications)**: a tenant applying for a
  rental submits name/phone/location/occupation/next-of-kin; it shows up
  masked to the landlord under **Leads** until they spend 1 unlock credit.
- **Messages (pay-to-unlock chat)**: when someone who hasn't messaged you
  before writes in, you see *that* a message arrived but not its contents
  until you spend 1 unlock credit on that conversation. Whoever sends the
  first message in a thread always sees their own side in full.
- **Unlock credits**: bought in packs (default: 5 credits / $10, configurable
  via `UNLOCK_PACK_SIZE`/`UNLOCK_PACK_PRICE`/`UNLOCK_PACK_CURRENCY`) through
  EcoCash, OneMoney or PayPal.
- **Favorites**, **admin dashboard** (stats, user/payment lists, listing
  moderation, manual payment confirmation), **external-listing import**.
- **Owner notifications**: Telegram message on a new lead or a confirmed
  payment — see "Notifications" below.

## About payments (please read before going live)

`server/payments/providers.js` has one adapter per provider. **None of them
move real money automatically right now**:

- **EcoCash** (until you register as a merchant): shows the payer a personal
  EcoCash number (`ECOCASH_RECEIVE_NUMBER`, default `0780636328`) to send
  money to directly, with a payment reference. You then manually confirm it
  via **Admin → Payments → Mark completed** once you've checked the money
  landed — that's what actually grants unlock credits.
- **OneMoney / PayPal**: still in a clearly-labeled mock mode pending real
  merchant/API credentials.

To go fully live:
1. **EcoCash** — register as a merchant with Econet Wireless for a merchant
   code + API key, set `ECOCASH_MERCHANT_CODE`/`ECOCASH_API_KEY`, then fill in
   the real API call in `providers.js` (marked with a comment).
2. **OneMoney** — register with NetOne, same pattern.
3. **PayPal** — create an app at developer.paypal.com for a client ID/secret.
4. Wire up each provider's **webhook signature verification** in
   `server/routes/payments.js` (`webhook`) before trusting any webhook
   payload in production — right now it's a plain unverified endpoint, and
   the admin "Mark completed" button should be locked down or removed once
   real webhooks are driving confirmations.

## Notifications

`server/notify.js` sends you a Telegram message when a new lead comes in or a
payment is confirmed. Without `TELEGRAM_BOT_TOKEN`/`TELEGRAM_CHAT_ID` set, it
just logs to the server console instead (visible in Render's Logs tab) — so
nothing breaks if you skip this. To enable it for real:
1. Message **@BotFather** on Telegram, send `/newbot`, follow the prompts —
   you get a token like `123456:ABC-DEF...`.
2. Message your new bot anything, then open
   `https://api.telegram.org/bot<token>/getUpdates` in a browser — your chat
   id is the number in `"chat":{"id": ...}`.
3. Set `TELEGRAM_BOT_TOKEN` and `TELEGRAM_CHAT_ID` in Render's Environment tab.

## Project layout

```
server/
  index.js          — HTTP server, routing table, static file serving
  db.js             — Postgres schema + migrations (via `pg`)
  auth.js           — password hashing + session tokens
  credits.js        — unlock-credit grant/spend logic
  notify.js         — Telegram owner notifications (console fallback)
  config.js         — env-driven settings (pack pricing, EcoCash number)
  util.js           — small JSON helpers
  payments/
    providers.js    — EcoCash/OneMoney/PayPal adapters
  routes/
    auth.js, listings.js, messages.js, payments.js, favorites.js,
    leads.js, credits.js, admin.js, uploads.js
public/
  index.html, css/styles.css, js/app.js   — the whole front end
scripts/
  make-admin.js     — promote a user to admin from the command line
uploads/            — uploaded listing photos (local disk — see limits below)
```

## Known limits to plan around

- No rate limiting or CAPTCHA on registration/login yet — worth adding before
  opening this to the public internet.
- Image uploads are stored on local disk, which is **also wiped on every
  Render redeploy** (same root cause as the database issue) — for anything
  you want to keep long-term, move uploads to object storage (e.g. an
  S3-compatible bucket) rather than local disk.
- EcoCash/OneMoney payment confirmation is manual until you register as a
  merchant and wire up real webhooks (see "About payments").
