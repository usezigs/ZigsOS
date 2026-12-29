import assert from 'node:assert/strict';
import { createCardStagingPreflight, lasoPreflightFetch } from '../src/card-staging-preflight.js';

const origin = 'https://staging.zigs.app';
const base = `${origin}/api/cards/pilot`;
const laso = 'https://laso.finance';
const selections = [];
const transport = lasoPreflightFetch(async (url, init) => {
  selections.push([url, init.headers, init]);
  return new Response(null, { status: 402 });
});

assert.equal((await createCardStagingPreflight()(new Request(base))).status, 404);
assert.equal((await createCardStagingPreflight({ enabled: 'true', origin,
  get authenticate() { assert.fail('disabled staging inspected dependencies'); },
})(new Request(base))).status, 404);
assert.equal((await createCardStagingPreflight({ enabled: true, origin: 'https://zigs.app',
  get authenticate() { assert.fail('production inspected staging dependencies'); },
})(new Request(base))).status, 404);

assert.equal((await transport(`${laso}/get-card?amount=5.25`)).status, 402);
await transport(`${laso}/get-pricing`);
await transport(`${laso}/auth`, { headers: { 'SIGN-IN-WITH-X': 'synthetic' } });
await transport(`${laso}/get-card-data?card_id=example-card`, { headers: { authorization: 'Bearer example.jwt' } });
for (const [, headers, init] of selections) {
  assert.equal(init.redirect, 'error');
  assert.equal(init.credentials, 'omit');
  assert.equal(init.cache, 'no-store');
  assert.equal(headers.has('payment-signature'), false);
}

const blocked = [
  [`${laso}/get-card?amount=5`, { headers: { 'PAYMENT-SIGNATURE': 'synthetic' } }],
  [`${laso}/get-card?amount=5`, { headers: { 'X-PAYMENT': 'synthetic' } }],
  [`${laso}/get-card-data?card_id=example`, { headers: { authorization: 'Payment synthetic' } }],
  [`${laso}/get-card?amount=5`, { headers: { authorization: 'Bearer example.jwt' } }],
  [`${laso}/get-card?amount=5&format=html`],
  [`${laso}/get-card-data`],
  [`${laso}/fund-card-balance?amount=5`],
  [`${laso}/auth`, { method: 'POST', body: '{}' }],
  [`${laso}/get-card?amount=5`, { headers: { cookie: 'example=only' } }],
  ['https://issuer.example.invalid/get-card?amount=5'],
];
for (const [url, options] of blocked) assert.throws(() => transport(url, options), /unpaid preflight/);
assert.equal(selections.length, 4, 'blocked requests never reached transport');
console.log('Cards staging preflight defaults off and only sends unsigned quotes and scoped issuer reads.');

const reloadableReads = [];
const reloadable = lasoPreflightFetch(async (url, init) => {
  reloadableReads.push(new Request(url, init));
  return new Response(null, { status: 402 });
}, { reloadable: true });

await reloadable(`${laso}/get-card-issuer-status`, { headers: { authorization: 'Bearer example.jwt' } });
await reloadable(`${laso}/list-card-transactions?limit=20`, { headers: { authorization: 'Bearer example.jwt' } });
await reloadable(`${laso}/fund-card-balance?amount=5.25`);
for (const [url, options] of [
  [`${laso}/get-card-issuer-status`],
  [`${laso}/list-card-transactions?limit=21`, { headers: { authorization: 'Bearer example.jwt' } }],
  [`${laso}/fund-card-balance?amount=5.25`, { headers: { 'PAYMENT-SIGNATURE': 'synthetic' } }],
  [`${laso}/create-reloadable-card`, { method: 'POST', body: '{}' }],
]) assert.throws(() => reloadable(url, options), /unpaid preflight/);
assert.equal(reloadableReads.length, 3);
assert.ok(reloadableReads.every(request => request.method === 'GET' && !request.headers.has('payment-signature')));
console.log('Reloadable staging transport allows unsigned quotes and scoped reads only.');
