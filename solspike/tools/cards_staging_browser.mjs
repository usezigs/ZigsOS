import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';
import { browserName, browserOutput, launchTestBrowser } from '../harness/browser-test.mjs';
import { overviewFixture } from '../harness/overview-redesign-fixture.mjs';
import { LASO_CARD_PRODUCT, LASO_SOLANA_NETWORK, LASO_SOLANA_USDC } from '../../cf/src/laso-card-quotes.js';
import { nearBase58 } from '../../web/near-quote-signature.js';

process.chdir(fileURLToPath(new URL('../../', import.meta.url)));
const origin = 'https://staging.zigs.app';
const base = '/api/cards/pilot';
const output = browserOutput(`cards-staging-${browserName}`, process.env.ZIGS_CARDS_OUTPUT);
const payer = '8DYCAhqwQSKqqL1h8V1XmY1BTcMWxrASQYKNMy87jeg3';
const payTo = '9DYCAhqwQSKqqL1h8V1XmY1BTcMWxrASQYKNMy87jeg3';
const feePayer = '7DYCAhqwQSKqqL1h8V1XmY1BTcMWxrASQYKNMy87jeg3';
const orderId = 'example-staging-order';
const signature = nearBase58(new Uint8Array(64).fill(23));
const browser = await launchTestBrowser();

async function activate(page, expected, reloadable = false) {
  assert.equal(await page.evaluate(async (reloadable) => {
    const { startCardsStagingPreflight } = await import('/card-staging-preflight.js');
    const enabled = startCardsStagingPreflight({ reloadable });
    if (enabled) (await import('/app-loop.js')).draw();
    return enabled;
  }, reloadable), expected);
}

async function selectCards(page) {
  const menu = page.locator('#wallet-menu');
  await page.locator('[data-sidebar-nav="overview"]').waitFor({ state: 'attached' });
  if (await menu.isVisible()) {
    await menu.click();
    await page.locator('#wallet-menu[aria-expanded="true"]').waitFor();
  }
  await page.locator('[data-sidebar-nav="feature-personal-cards"]').click();
}

async function check({ width, height }) {
  const context = await browser.newContext({ viewport: { width, height }, reducedMotion: 'reduce' });
  const page = await context.newPage();
  const errors = [], writes = [];
  const heading = name => page.getByRole('heading', { name, exact: true });
  const button = name => page.getByRole('button', { name, exact: true });
  const order = { id: orderId, payer, state: 'funded', faceCents: 500, paymentUsdcAtomic: '5000000',
    providerFeeUsdcAtomic: '0', validUntil: Date.now() + 600_000, openingUsdcAtomic: '5000000' };
  const approval = { x402Version: 2, product: LASO_CARD_PRODUCT, scheme: 'exact', network: LASO_SOLANA_NETWORK,
    asset: LASO_SOLANA_USDC, paymentUsdcAtomic: '5000000', faceCents: 500, providerFeeUsdcAtomic: '0',
    resourceUrl: 'https://laso.finance/get-card?amount=5', payTo, feePayer,
    validUntil: Date.now() + 300_000, maxTimeoutSeconds: 300 };
  const challenge = { id: 'example-review', validUntil: approval.validUntil, payee: payTo, feePayer,
    amountUsdcAtomic: '5000000' };
  let funded = false, replay = false, reconciliations = 0, summaryReads = 0;
  let observedState = 'uncertain';
  const state = () => ({ ...order, challenge, state: observedState });
  page.on('pageerror', error => errors.push(error.name));
  page.setDefaultTimeout(8000);
  const capture = async filename => {
    await page.evaluate(() => document.fonts.ready);
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
    await page.screenshot({ path: resolve(output, `${filename}-${width}.png`), fullPage: true });
  };
  try {
    await overviewFixture(context, page, { origin });
    await context.route(origin + base + '**', async route => {
      const request = route.request(), path = new URL(request.url()).pathname;
      const method = request.method();
      if (method === 'POST') writes.push(path);
      if (method === 'GET' && path === base) {
        return route.fulfill({ json: { payer, issuerConnected: true, ...(replay ? { order: state() } : {}) } });
      }
      if (method === 'POST' && path === `${base}/orders`) {
        assert.deepEqual(request.postDataJSON(), { faceCents: 500 });
        const shortfall = { state: 'needsUsdc', paymentUsdcAtomic: '5000000',
          availableUsdcAtomic: '0', shortfallUsdcAtomic: '5000000', receive: { payer, tokenAccount: payTo,
            accountInitialized: true, mint: LASO_SOLANA_USDC, network: LASO_SOLANA_NETWORK } };
        return route.fulfill({ json: funded ? { order } : shortfall });
      }
      if (method === 'POST' && path === `${base}/orders/${orderId}/review`) {
        assert.deepEqual(request.postDataJSON(), {});
        return route.fulfill({ json: { order: { ...order, challenge, state: 'paymentReview' }, approval } });
      }
      if (method === 'GET' && path === `${base}/cards/${orderId}`) {
        if (++summaryReads === 1) return route.fulfill({ status: 503, json: { error: 'temporarily_unavailable' } });
        if (summaryReads === 2) return route.fulfill({ json: { status: 'pending', displayState: 'pending' } });
        return route.fulfill({ json: { status: 'ready', displayState: 'ready', lastFour: '4242' } });
      }
      if (method === 'POST' && path === `${base}/orders/${orderId}/reconcile`) {
        assert.deepEqual(request.postDataJSON(), {});
        if (++reconciliations === 1) return route.fulfill({ status: 503, json: { error: 'temporarily_unavailable' } });
        if (reconciliations === 2) return route.fulfill({ json: { order: state(), chainPayment: { signature, slot: 42 } } });
        observedState = reconciliations === 3 ? 'issuing' : 'ready';
        return route.fulfill({ json: { order: state() } });
      }
      return route.fulfill({ status: 404, json: { error: 'not_found' } });
    });
    await selectCards(page);
    await heading('Cards are not available yet').waitFor();
    await capture('default-off');
    await activate(page, true);
    await heading('Cards staging').waitFor();
    await button('Check USDC and prepare quote').click();
    await page.getByText('USDC shortfall', { exact: true }).waitFor();
    funded = true;
    await button('Check USDC and prepare quote').click();
    await heading('Quote ready').waitFor();
    await page.getByText('Solana mainnet', { exact: true }).waitFor();
    await capture('unsigned-quote');
    assert.equal(await button('Approve card payment').count(), 0);

    replay = true;
    await page.reload();
    await activate(page, true);
    await selectCards(page);
    await heading('Payment outcome unknown').waitFor();
    await capture('same-order-uncertain');
    await button('Check original order').click();
    await page.getByRole('alert').filter({ hasText: 'The latest status is unavailable.' }).waitFor();
    await heading('Payment outcome unknown').waitFor();
    assert.ok(await page.getByText(orderId, { exact: true }).isVisible());
    assert.equal(await button('Prepare another quote').count(), 0);
    await button('Check original order').click();
    await heading('Payment confirmed · card issuance unverified').waitFor();
    assert.ok(await page.getByText(signature, { exact: true }).isVisible());
    assert.equal(await button('Prepare another quote').count(), 0);
    assert.equal(await button('Approve card payment').count(), 0);
    await capture('payment-confirmed-card-unverified');
    await button('Check original order').click();
    await heading('Payment confirmed · issuance pending').waitFor();
    assert.equal(await button('Prepare another quote').count(), 0);
    await button('Check original order').click();
    await heading('Card ready').waitFor();
    await page.getByRole('alert').filter({ hasText: 'The card summary is temporarily unavailable.' }).waitFor();
    await capture('same-card-summary-unavailable');
    assert.equal(await page.getByText('•••• 4242', { exact: true }).count(), 0);
    const summaryButton = button('Check card summary');
    await summaryButton.focus();
    await page.keyboard.press('Enter');
    await page.getByRole('alert').filter({ hasText: 'The card summary is temporarily unavailable.' }).waitFor();
    await heading('Card ready').waitFor();
    assert.equal(await summaryButton.evaluate(element => element === document.activeElement), true);
    await page.keyboard.press('Enter');
    await page.getByText('•••• 4242', { exact: true }).waitFor();
    assert.equal(await heading('Card ready').evaluate(element => element === document.activeElement), true);
    assert.equal(await summaryButton.count(), 0);
    assert.equal(summaryReads, 3);
    await capture('same-card-summary-restored');
    assert.ok(await page.getByText(orderId, { exact: true }).isVisible());
    assert.deepEqual(writes, [`${base}/orders`, `${base}/orders`, `${base}/orders/${orderId}/review`,
      `${base}/orders/${orderId}/reconcile`, `${base}/orders/${orderId}/reconcile`,
      `${base}/orders/${orderId}/reconcile`, `${base}/orders/${orderId}/reconcile`]);
    assert.deepEqual(errors, []);
  } finally { await context.close(); }
}

async function checkReloadable({ width, height, colorScheme }) {
  const context = await browser.newContext({ viewport: { width, height }, reducedMotion: 'reduce',
    colorScheme, hasTouch: width < 600 });
  const page = await context.newPage();
  const heading = name => page.getByRole('heading', { name, exact: true });
  const button = name => page.getByRole('button', { name, exact: true });
  let topUp = null, issuance = { state: 'unavailable' }, createCalls = 0, issuerConnected = false;
  const errors = [], writes = [];
  const order = { id: orderId, payer, faceCents: 525, paymentUsdcAtomic: '5250000', shortfallUsdcAtomic: '0' };
  const quote = { network: LASO_SOLANA_NETWORK, providerFeeUsdcAtomic: '0', validUntil: Date.now() + 300_000 };
  const cardId = 'fixture-original-card';
  const root = base + '/reloadable';
  const path = root + '/orders/' + orderId;
  const capture = async (state) => {
    await page.evaluate(() => document.fonts.ready);
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
    await page.screenshot({ path: resolve(output, `reloadable-${state}-${width}-${colorScheme}.png`), fullPage: true });
  };
  page.on('pageerror', error => errors.push(error.name));
  page.setDefaultTimeout(8000);
  try {
    await overviewFixture(context, page, { origin });
    await context.route(origin + base + '**', async route => {
      const request = route.request(), target = new URL(request.url()).pathname;
      if (request.method() === 'GET' && target === root) {
        return route.fulfill({ json: { payer, issuerConnected, order: topUp, issuance } });
      }
      assert.equal(request.method(), 'POST');
      writes.push(target);
      if (target === root + '/orders') {
        assert.deepEqual(request.postDataJSON(), { faceCents: 525 });
        topUp = { ...order, state: 'needsFunding', shortfallUsdcAtomic: '3000000' };
      } else {
        assert.deepEqual(request.postDataJSON(), {});
        if (target === path + '/review') {
          topUp = { ...order, state: 'paymentReview' };
          return route.fulfill({ json: { order: topUp, issuance, quote } });
        }
        if (target === path + '/card') {
          assert.equal(issuance.state, 'notStarted');
          createCalls++;
          issuance = { state: 'pending' };
          return route.abort();
        }
        assert.equal(target, path + '/reconcile');
        if (topUp.state === 'needsFunding') topUp = { ...order, state: 'funded' };
        else if (topUp.state === 'uncertain') {
          topUp = { ...order, state: 'credited', delivery: 'credited' };
          issuance = { state: 'notStarted' };
        } else if (issuance.state === 'pending') {
          issuance = { state: 'ready', cardId };
        }
      }
      return route.fulfill({ json: { order: topUp, issuance } });
    });
    await selectCards(page);
    await heading('Cards are not available yet').waitFor();
    await capture('off');
    await activate(page, true, true);
    await heading('Issuer connection required').waitFor();
    assert.equal(await button('Check USDC and prepare quote').count(), 0);
    issuerConnected = true;
    await button('Check issuer connection').click();
    await page.getByLabel('Top-up value in USD').fill('5.25');
    await button('Check USDC and prepare quote').click();
    await heading('Public Solana USDC needed').waitFor();
    await button('Check original order').click();
    await heading('Ready to review').waitFor();
    await button('Review Laso quote').click();
    await heading('Top-up quote').waitFor();
    await page.getByText('5.25 USDC', { exact: true }).waitFor();
    await capture('quote');

    // Synthetic payment was dispatched outside the staging interface.
    topUp = { ...order, state: 'uncertain' };
    await page.reload();
    await activate(page, true, true);
    await selectCards(page);
    await heading('Payment outcome unknown').waitFor();
    await button('Check original order').click();
    await heading('Issuer credit confirmed').waitFor();
    await button('Create mock card').click();
    await page.getByRole('alert').waitFor({ state: 'visible' });
    await heading('Card creation pending').waitFor();
    assert.equal(await button('Create mock card').count(), 0);
    await capture('lost-response');
    await page.reload();
    await activate(page, true, true);
    await selectCards(page);
    await heading('Card creation pending').waitFor();
    assert.ok(await page.getByText(orderId, { exact: true }).isVisible());
    assert.equal(await button('Create mock card').count(), 0);
    const recover = button('Check original order');
    if (width < 600) await recover.tap();
    else {
      await recover.focus();
      await page.keyboard.press('Enter');
    }
    const ready = heading('Mock reloadable card ready');
    await ready.waitFor();
    assert.ok(await page.getByText(cardId, { exact: true }).isVisible());
    if (width >= 600) assert.equal(await ready.evaluate(element => element === document.activeElement), true);
    assert.equal(await button('Approve card payment').count(), 0);
    assert.equal(await button('Create mock card').count(), 0);
    await capture('original-card');
    await page.reload();
    await activate(page, true, true);
    await selectCards(page);
    await ready.waitFor();

    // A separate fixture order represents an outage longer than the replay window.
    topUp = { ...order, id: 'fixture-expired-order', state: 'credited', delivery: 'credited' };
    issuance = { state: 'expired' };
    await page.reload();
    await activate(page, true, true);
    await selectCards(page);
    await heading('Card creation remains unresolved').waitFor();
    assert.ok(await page.getByText('fixture-expired-order', { exact: true }).isVisible());
    assert.equal(await button('Create mock card').count(), 0);
    assert.equal(await button('Check original order').count(), 0);
    assert.equal(createCalls, 1);
    assert.deepEqual(writes, [root + '/orders', path + '/reconcile', path + '/review', path + '/reconcile', path + '/card', path + '/reconcile']);
    assert.deepEqual(errors, []);
  } finally { await context.close(); }
}

try {
  const ordinary = await browser.newContext();
  try {
    const page = await ordinary.newPage();
    await overviewFixture(ordinary, page);
    await activate(page, false);
  } finally { await ordinary.close(); }
  await check({ width: 1440, height: 900 });
  await check({ width: 390, height: 844 });
  for (const colorScheme of ['dark', 'light']) {
    await checkReloadable({ width: 1440, height: 900, colorScheme });
    await checkReloadable({ width: 390, height: 750, colorScheme });
  }
  console.log(`Reloadable staging (${browserName}): lost response, same order and card after reload, keyboard and touch passed.`);
  console.log(`Cards staging (${browserName}): default off, chain-only confirmation, and same-card summary recovery passed.`);
} finally { await browser.close(); }
