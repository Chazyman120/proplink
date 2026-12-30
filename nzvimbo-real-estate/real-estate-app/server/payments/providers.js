'use strict';
/**
 * Payment provider adapters.
 *
 * Each adapter exposes initiate(payment) -> { status, provider_ref, redirect_url? }
 *
 * IMPORTANT: None of these call a real payment network. They are wired up so
 * that once you have real merchant credentials, you replace the body of
 * `initiate()` with the actual API call documented by each provider, using
 * the credentials from environment variables. Until you do that, every
 * provider runs in MOCK MODE and clearly marks payments as such — this app
 * will never silently pretend a real payment succeeded.
 *
 * Where to get real credentials:
 *  - EcoCash: register as an EcoCash merchant with Econet Wireless (Zimbabwe)
 *    to get a merchant code + API key for their Merchant API.
 *  - OneMoney: register as a merchant with NetOne (Zimbabwe) for API access.
 *  - PayPal: create a developer app at developer.paypal.com to get a
 *    client ID + secret for the PayPal REST API (Orders/Checkout).
 */

const crypto = require('crypto');
const config = require('../config');

function mockRef(prefix) {
  return `${prefix}_${crypto.randomBytes(8).toString('hex')}`;
}

const ecocash = {
  name: 'ecocash',
  configured: () => Boolean(process.env.ECOCASH_MERCHANT_CODE && process.env.ECOCASH_API_KEY),
  async initiate(payment) {
    if (!this.configured()) {
      // No EcoCash Merchant API registered yet, so this can't confirm
      // payment automatically. Instead, point the payer at a personal
      // EcoCash number to send money to manually; an admin then confirms
      // it by hand via Admin → Payments → "Mark completed" (which is what
      // actually grants unlock-pack credits — see server/credits.js).
      // Replace this whole block with a real EcoCash Merchant API call
      // once ECOCASH_MERCHANT_CODE / ECOCASH_API_KEY are set.
      return {
        status: 'pending',
        provider_ref: mockRef('ECOCASH_MANUAL'),
        note: `Send ${payment.currency} ${payment.amount} via EcoCash to ${config.ECOCASH_RECEIVE_NUMBER}, ` +
              `using "Payment #${payment.id}" as the reference. Your credits/payment will be confirmed ` +
              `once the admin verifies the money landed — this isn't instant since there's no merchant API yet.`,
      };
    }
    // --- Real integration goes here ---
    // const resp = await fetch('https://<ecocash-api-endpoint>/transactions', {
    //   method: 'POST',
    //   headers: { Authorization: `Bearer ${process.env.ECOCASH_API_KEY}` },
    //   body: JSON.stringify({ merchant: process.env.ECOCASH_MERCHANT_CODE, ...payment }),
    // });
    // return await resp.json();
    throw new Error('EcoCash live integration not implemented — fill in the real API call above.');
  },
};

const onemoney = {
  name: 'onemoney',
  configured: () => Boolean(process.env.ONEMONEY_MERCHANT_ID && process.env.ONEMONEY_API_KEY),
  async initiate(payment) {
    if (!this.configured()) {
      return {
        status: 'pending',
        provider_ref: mockRef('MOCK_ONEMONEY'),
        note: 'MOCK MODE: no OneMoney credentials configured. This is a simulated transaction only.',
      };
    }
    throw new Error('OneMoney live integration not implemented — fill in the real API call.');
  },
};

const paypal = {
  name: 'paypal',
  configured: () => Boolean(process.env.PAYPAL_CLIENT_ID && process.env.PAYPAL_CLIENT_SECRET),
  async initiate(payment) {
    if (!this.configured()) {
      return {
        status: 'pending',
        provider_ref: mockRef('MOCK_PAYPAL'),
        note: 'MOCK MODE: no PayPal credentials configured. This is a simulated transaction only.',
      };
    }
    // --- Real integration goes here ---
    // 1. POST https://api-m.paypal.com/v1/oauth2/token (client_credentials) to get an access token
    // 2. POST https://api-m.paypal.com/v2/checkout/orders to create an order
    // 3. Return the approval `redirect_url` link from the order response
    throw new Error('PayPal live integration not implemented — fill in the real API calls above.');
  },
};

const PROVIDERS = { ecocash, onemoney, paypal };

module.exports = { PROVIDERS };
