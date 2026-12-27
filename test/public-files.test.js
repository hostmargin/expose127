'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { start } = require('./helper');

test('only the site images are public, never the database or the code', async (t) => {
  const app = await start(6191);
  t.after(app.stop);

  for (const url of ['/', '/privacy', '/favicon.ico', '/logo-expose127.png', '/social/facebook-post.png']) {
    assert.equal((await app.get(url)).status, 200, url);
  }
  for (const url of ['/data/expose127.db', '/data/expose127.db-wal', '/src/server.js', '/src/config.js', '/package.json', '/ecosystem.config.js',
    '/.env', '/.env.example', '/node_modules/express/package.json', '/social/../package.json', '/social/%2e%2e/package.json', '/social/..%2fdata/expose127.db', '//data/expose127.db']) {
    assert.equal((await app.get(url)).status, 404, url);
  }
});
