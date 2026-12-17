// Only run on an isolated, local Next build with the catalog unconfigured.
import assert from 'node:assert/strict';
const root = 'http://127.0.0.1:3312';
const call = path => fetch(root + path, { redirect: 'error', signal: AbortSignal.timeout(15000) });
const empty = await call('/api/search');
assert.equal(empty.status, 200);
assert.equal((await empty.json()).error, null);
const search = await call('/api/search?q=' + encodeURIComponent('مبرمج'));
assert.equal(search.status, 503);
assert.match(search.headers.get('cache-control'), /no-store/);
assert.equal((await search.json()).error.code, 'SEARCH_FAILED');
console.log('OK: empty suggestions vs unavailable catalog, no-store');
