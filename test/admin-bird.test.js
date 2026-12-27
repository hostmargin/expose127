'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const { start } = require('./helper');

const STAFF = 'staff-secret-0123456789abcdefghijklmnop';
const CUSTOMER = 'customer-secret-0123456789abcdefghijkl';
const BIRD = 'https://bird.example/admin-panels/expose127';
const ENV = { BIRD_STAFF_SECRET: STAFF, SSO_SECRET: CUSTOMER, ADMIN_SECRET: 'cookie-secret', BIRD_ADMIN_URL: BIRD, ADMIN_EMAIL: '', ADMIN_PASSWORD_HASH: '' };
const now = () => Math.floor(Date.now() / 1000);

function token(claims = {}, secret = STAFF) {
  const body = Buffer.from(JSON.stringify({ aud: 'expose127-admin', sub: 1, email: 'asha@bird.test', name: 'Asha', exp: now() + 60, nonce: crypto.randomBytes(16).toString('hex'), ...claims })).toString('base64url');
  return `${body}.${crypto.createHmac('sha256', secret).update(body).digest('base64url')}`;
}
const cookieOf = (res) => (res.headers.get('set-cookie') || '').split(';')[0];
const sso = (app, t) => app.get(`/admin/sso?token=${encodeURIComponent(t)}`);

test('staff from BIRD open the admin panel, once per token', async (t) => {
  const app = await start(6192, ENV);
  t.after(app.stop);

  const signedOutVisit = await app.get('/admin');
  assert.equal(signedOutVisit.headers.get('location'), BIRD);
  assert.equal((await app.get('/admin', { 'X-Requested-With': 'fetch' })).status, 401);

  const pass = token();
  const res = await sso(app, pass);
  assert.equal(res.status, 302);
  assert.equal(res.headers.get('location'), '/admin');
  assert.match(res.headers.get('set-cookie'), /Max-Age=3600; Path=\/; HttpOnly; Secure; SameSite=Lax/);
  assert.equal((await app.get('/admin', { Cookie: cookieOf(res) })).status, 200);
  assert.match(app.output(), /signed in through BIRD: "asha@bird\.test"/);

  const again = await sso(app, pass);
  assert.equal(again.status, 403);
  assert.equal(again.headers.get('set-cookie'), null);
});

test('tokens that are not BIRD staff tokens are refused', async (t) => {
  const app = await start(6193, ENV);
  t.after(app.stop);

  const good = token();
  const bad = {
    'signed with the customer secret': token({}, CUSTOMER),
    'for another app': token({ aud: 'dinezilla-admin' }),
    'a customer token shape': token({ aud: undefined, cid: 5 }),
    expired: token({ exp: now() - 1 }),
    'lives too long': token({ exp: now() + 3600 }),
    'expiry not a number': token({ exp: 'never' }),
    'no nonce': token({ nonce: undefined }),
    'no email': token({ email: '' }),
    tampered: `${good.slice(0, 10)}x${good.slice(11)}`,
    'no signature': good.split('.')[0],
    empty: '',
  };
  for (const [why, t2] of Object.entries(bad)) {
    const res = await sso(app, t2);
    assert.equal(res.status, 403, why);
    assert.equal(res.headers.get('set-cookie'), null, why);
  }
  assert.equal((await app.get('/admin/sso?token[]=a&token[]=b')).status, 403);
  // Nor does a staff token open a customer's dashboard.
  assert.equal((await app.get(`/sso?token=${token({ cid: 5, exp: Date.now() + 60000 })}`)).headers.get('set-cookie'), null);
});

test('signing out ends that session only', async (t) => {
  const app = await start(6194, ENV);
  t.after(app.stop);

  const asha = cookieOf(await sso(app, token()));
  const ravi = cookieOf(await sso(app, token({ email: 'ravi@bird.test' })));
  const out = await app.get('/admin/logout', { Cookie: asha });
  assert.equal(out.headers.get('location'), '/admin/login');
  assert.equal((await app.get('/admin', { Cookie: asha })).status, 302);
  assert.equal((await app.get('/admin', { Cookie: ravi })).status, 200);

  const page = await (await app.get('/admin/login')).text();
  assert.match(page, /Sign in with BIRD/);
  assert.doesNotMatch(page, /type="password"/);
});

test('without a proper staff secret BIRD sign-in is off and the old account still works', async (t) => {
  const s = 'ab'.repeat(16);
  const hash = `scrypt$16384$8$1$${s}$${crypto.scryptSync('old-password', s, 64, { N: 16384, r: 8, p: 1, maxmem: 64 * 1024 * 1024 }).toString('hex')}`;
  const old = { ...ENV, ADMIN_EMAIL: 'ops@bird.test', ADMIN_PASSWORD_HASH: hash };
  const [none, short, same] = await Promise.all([
    start(6195, { ...old, BIRD_STAFF_SECRET: '' }), start(6196, { ...old, BIRD_STAFF_SECRET: 'short' }), start(6197, { ...old, BIRD_STAFF_SECRET: CUSTOMER }),
  ]);
  t.after(() => Promise.all([none.stop(), short.stop(), same.stop()]));

  assert.equal((await sso(none, token({}, ''))).status, 403);
  assert.equal((await sso(short, token({}, 'short'))).status, 403);
  assert.equal((await sso(same, token({}, CUSTOMER))).status, 403);

  assert.equal((await none.get('/admin')).headers.get('location'), '/admin/login');
  assert.equal((await none.post('/admin/login', { email: 'ops@bird.test', password: 'wrong' })).status, 401);
  const res = await none.post('/admin/login', { email: 'ops@bird.test', password: 'old-password' });
  assert.equal((await none.get('/admin', { Cookie: cookieOf(res) })).status, 200);
});
