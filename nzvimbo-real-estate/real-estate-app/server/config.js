'use strict';
/**
 * App-wide config pulled from environment variables, with sane defaults.
 * Override any of these in Render's Environment tab (or a local .env) —
 * no code change needed.
 */
module.exports = {
  UNLOCK_PACK_SIZE: Number(process.env.UNLOCK_PACK_SIZE || 5),
  UNLOCK_PACK_PRICE: Number(process.env.UNLOCK_PACK_PRICE || 10),
  UNLOCK_PACK_CURRENCY: process.env.UNLOCK_PACK_CURRENCY || 'USD',

  // The EcoCash number buyers should manually send money to while there's no
  // registered EcoCash Merchant API (see server/payments/providers.js). This
  // is a personal/agent number, not a merchant code — real-time confirmation
  // still isn't possible without the Merchant API, so payments made this way
  // are confirmed manually via Admin → Payments → "Mark completed".
  ECOCASH_RECEIVE_NUMBER: process.env.ECOCASH_RECEIVE_NUMBER || '0780636328',
};
