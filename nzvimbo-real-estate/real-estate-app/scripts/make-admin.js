#!/usr/bin/env node
'use strict';
/**
 * Promote an existing user to the admin role.
 * Usage: node scripts/make-admin.js someone@example.com
 * (Needs DATABASE_URL set in the environment, same as the server.)
 */
const db = require('../server/db');

const email = process.argv[2];
if (!email) {
  console.error('Usage: node scripts/make-admin.js <email>');
  process.exit(1);
}

(async () => {
  await db.ready();
  const user = await db.prepare('SELECT id, name, role FROM users WHERE email = ?').get(email.toLowerCase());
  if (!user) {
    console.error(`No user found with email ${email}. Register the account first, then run this.`);
    process.exit(1);
  }
  await db.prepare("UPDATE users SET role = 'admin' WHERE id = ?").run(user.id);
  console.log(`${user.name} (${email}) is now an admin.`);
  await db.pool.end();
})();
