'use strict';

const crypto = require('crypto');
const cfg = require('./config');

// Staff open /admin from BIRD (BI's staff app), which checks their password,
// their two-factor code and that they've been given this panel. BIRD then
// sends them here with a one-minute, one-use token signed with
// BIRD_STAFF_SECRET — never SSO_SECRET, which signs customers' tokens.

const AUDIENCE = 'expose127-admin';
const MAX_LIFETIME_S = 120;
const MIN_SECRET_LENGTH = 32;

// nonce -> expiry (s). Tokens die within two minutes, so this stays tiny.
const used = new Map();

function isConfigured() {
  return cfg.BIRD_STAFF_SECRET.length >= MIN_SECRET_LENGTH
    && cfg.BIRD_STAFF_SECRET !== cfg.SSO_SECRET
    && !!cfg.ADMIN_SECRET;
}

/** The member of staff this token is for, or null. A token works once. */
function verifyStaffToken(token) {
  if (!isConfigured() || typeof token !== 'string') return null;

  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const expected = crypto.createHmac('sha256', cfg.BIRD_STAFF_SECRET).update(parts[0]).digest();
  const given = Buffer.from(parts[1], 'base64url');
  if (given.length !== expected.length || !crypto.timingSafeEqual(given, expected)) return null;

  let claims;
  try {
    claims = JSON.parse(Buffer.from(parts[0], 'base64url').toString('utf8'));
  } catch {
    return null;
  }

  const now = Math.floor(Date.now() / 1000);
  if (!claims || claims.aud !== AUDIENCE || !claims.email || typeof claims.nonce !== 'string' || claims.nonce.length < 16) return null;
  if (!Number.isInteger(claims.exp) || claims.exp < now || claims.exp > now + MAX_LIFETIME_S) return null;

  for (const [nonce, exp] of used) if (exp < now) used.delete(nonce);
  if (used.has(claims.nonce)) return null;
  used.set(claims.nonce, claims.exp);

  return { email: String(claims.email) };
}

module.exports = { isConfigured, verifyStaffToken };
