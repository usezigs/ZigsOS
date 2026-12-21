// Real renderers with synthetic state; no signing, deposits, or live wallet submissions.
import assert from 'node:assert/strict';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { browserName, browserOutput, launchTestBrowser } from '../../solspike/harness/browser-test.mjs';
import { overviewFixture, settleOverview } from '../../solspike/harness/overview-redesign-fixture.mjs';

process.chdir(fileURLToPath(new URL('../../', import.meta.url)));
const output = browserOutput('swap-flow-' + browserName);
const browser = await launchTestBrowser();
const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, reducedMotion: 'reduce' });
const page = await context.newPage(), errors = [];
page.on('pageerror', error => errors.push(error.message));
const button = name => page.getByRole('button', { name, exact: true });
async function network(value) {
  await page.evaluate(async value => {
    const { state, ui } = await import('/app-state.js');
    const { signPins } = await import('/app-filter.js');
    const g = { ...state.g, network: value };
    Object.assign(state, { g, groups: [g] });
    signPins['confirmednet:' + g.id] = value;
    ui.tab = 'overview';
    (await import('/app-loop.js')).draw();
  }, value);
  await settleOverview(page);
}

function rgba(color) {
  const channels = /^rgba?\(([^)]+)\)$/.exec(color);
  assert.ok(channels, `Expected a computed sRGB color, got ${color}`);
  const [r, g, b, alpha = 1] = channels[1].split(',').map(Number);
  return [r, g, b, alpha];
}

function overOpaque([r, g, b, alpha], ground) {
  return [r, g, b].map((channel, i) => channel * alpha + ground[i] * (1 - alpha));
}

function luminance(rgb) {
  return rgb.reduce((total, channel, i) => {
    const s = channel / 255;
    const linear = s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
    return total + linear * [0.2126, 0.7152, 0.0722][i];
  }, 0);
}

async function assertReviewGround(reviewDialog, end, description) {
  const styles = await reviewDialog.locator('.swap-agree > span').evaluate((text, end) => {
    const dialog = text.closest('dialog');
    dialog.scrollTop = end === 'top' ? 0 : dialog.scrollHeight;
    const sheet = document.createElement('span');
    sheet.style.color = 'var(--sheet)';
    dialog.append(sheet);
    const expected = getComputedStyle(sheet).color;
    sheet.remove();
    const layers = [];
    for (let node = text; node !== dialog; node = node.parentElement) {
      layers.unshift(getComputedStyle(node).backgroundColor);
    }
    const material = dialog.querySelector(':scope > .openglass-backdrop-slot');
    return { expected, layers, root: getComputedStyle(dialog).backgroundColor,
      foreground: getComputedStyle(text).color, scrollTop: dialog.scrollTop,
      maxScroll: dialog.scrollHeight - dialog.clientHeight,
      materialVisible: material && getComputedStyle(material).display !== 'none' };
  }, end);
  const state = `${description} at scroll ${end}`;
  assert.ok(styles.maxScroll > 0, `${state}: review must overflow to exercise scrolling`);
  assert.ok(Math.abs(styles.scrollTop - (end === 'top' ? 0 : styles.maxScroll)) <= 1,
    `${state}: reached the requested scroll end`);
  const root = rgba(styles.root);
  assert.equal(root[3], 1, `${state}: review root has an opaque background`);
  assert.equal(styles.root, styles.expected, `${state}: review root uses the theme sheet token`);
  assert.ok(!styles.materialVisible, `${state}: OpenGlass material does not cover the ground`);
  const ground = styles.layers.reduce((below, color) => overOpaque(rgba(color), below), root.slice(0, 3));
  const levels = [luminance(ground), luminance(overOpaque(rgba(styles.foreground), ground))];
  const contrast = (Math.max(...levels) + 0.05) / (Math.min(...levels) + 0.05);
  assert.ok(contrast >= 4.5, `${state}: consent contrast is ${contrast.toFixed(2)}:1 (minimum 4.5:1)`);
  console.log(`${state}: consent contrast ${contrast.toFixed(2)}:1`);
}

try {
  await overviewFixture(context, page, { messaging: true, staticChain: true });
  await context.route('**/portfolio/prices', route => route.fulfill({ json: {
    source: 'kraken', prices: { zec: { usd: 50, at: Date.now() },
      sol: { usd: 100, at: Date.now() }, usdc: { usd: 1, at: Date.now() } },
  } }));
  for (const net of ['testnet', 'mainnet']) {
    await network(net);
    if (net === 'mainnet') await page.locator('.portfolio-chart').waitFor();
    for (const width of [1440, 390, 320]) for (const theme of ['dark', 'light']) {
      await page.setViewportSize({ width, height: 900 });
      await page.evaluate(t => document.documentElement.dataset.theme = t, theme);
      await settleOverview(page);
      for (const action of ['Send', 'Receive']) {
        await page.locator('[data-key="overview-' + action.toLowerCase() + '"]').click();
        const panel = page.locator(action === 'Send' ? '#panel-send' : '.receive-unified');
        await panel.waitFor();
        assert.ok(await panel.evaluate(n => n.scrollWidth <= n.clientWidth + 1),
          `${net} ${action}: payment surface stays inside the viewport`);
        await page.screenshot({ path: resolve(output, `payment-${net}-${action}-${width}-${theme}.png`) });
        if (action === 'Receive') await page.keyboard.press('Escape');
        else await page.evaluate(async () => {
          (await import('/app-send.js')).endSend();
          (await import('/app-state.js')).ui.tab = 'overview';
          (await import('/app-loop.js')).draw();
        });
      }
    }
  }

  // The shared receive sheet remains reachable through viewport changes.
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.locator('[data-key="overview-receive"]').click();
  await page.getByRole('dialog', { name: 'Receive', exact: true }).waitFor();
  await page.setViewportSize({ width: 320, height: 844 });
  await page.waitForTimeout(150);
  const resized = await page.locator('.receive-unified').boundingBox();
  assert.ok(resized.x >= 0 && resized.x + resized.width <= 321,
    'an open receive sheet follows viewport resizing');
  await page.keyboard.press('Escape');

  await page.evaluate(async () => {
    const { createSwap } = await import('/app-swap.js');
    const { MockSwapProvider } = await import('/swap-model.js');
    const { base58 } = await import('/sol/docs.js');
    const { draw } = await import('/app-loop.js');
    const attempts = { payments: 0, quotes: 0 };
    const provider = new MockSwapProvider();
    const preview = provider.previewQuote.bind(provider);
    let failPreview = false;
    provider.previewQuote = async (ask) => {
      if (!failPreview) return preview(ask);
      failPreview = false;
      throw new Error('This estimate is temporarily unavailable.');
    };
    provider.openSwap = async () => {
      attempts.quotes++;
      throw new Error('This live quote is temporarily unavailable. Try again.');
    };
    const journal = { load: async () => [], save: async record => [record], claimWithdrawal: async () => true };
    const source = { id: 'synthetic', name: 'Everyday wallet', network: 'mainnet', live: true,
      preferredFrom: 'sol', threshold: '2 of 3 devices', payout: { address: 'u1' + 'q'.repeat(105) }, journal,
      solGroup: { mode: 'private', refundTo: '7DYCAhqwQSKqqL1h8V1XmY1BTcMWxrASQYKNMy87jeg3',
        balanceAtomic: '1000000000', ready: () => null,
        pay: async () => { attempts.payments++; throw new Error('Synthetic ambiguous payment response'); } } };
    const swap = createSwap(source, provider);
    globalThis.swapFlowFixture = {
      attempts,
      failNextPreview: () => { failPreview = true; },
      receiving: base58('11'.repeat(32)),
      refund: source.solGroup.refundTo,
      enableUsdc: () => swap.setContext({ ...source, usdcLive: true }),
      trackPrivateSol: (legacy = false) => {
        const trackerSource = legacy ? { ...source, journal: undefined } : source;
        const tracker = legacy ? createSwap(trackerSource, provider) : swap;
        const now = Date.now();
        tracker.model.value.live = { from: 'sol', group: true, funding: 'private', routeChoice: 'public',
          wallet: source.name, walletId: source.id, saved: true, createdAt: now,
          swap: { confidentiality: 'public', amountIn: '100000000', amountOut: '1500000', minAmountOut: '1400000',
            depositAddress: base58('22'.repeat(32)), refundTo: source.solGroup.refundTo,
            recipient: source.payout.address, deadline: new Date(now + 3600000).toISOString(),
            correlationId: 'synthetic-proposal-outcome' },
          status: { status: 'PENDING_DEPOSIT', swap: { confidentiality: 'public' }, originTxs: [], destinationTxs: [] } };
        tracker.setContext(trackerSource);
        if (legacy) { globalThis.__messagingView = () => tracker.element; draw(); }
      },
    };
    globalThis.__messagingView = () => swap.element;
    (await import('/app-state.js')).ui.tab = 'swap';
    draw();
  });
  const route = page.locator('input[name="swap-execution"]');
  const privacy = button('What stays private?');
  const review = button('Review swap');
  const nearReview = page.getByRole('dialog', { name: 'Review swap', exact: true });
  const slippage = page.locator('.swap-settings summary');
  const settings = page.locator('.swap-settings-panel');
  assert.equal(await route.getAttribute('aria-label'), 'Confidential NEAR Intents');
  for (const [width, height] of [[1440, 900], [1366, 768], [1280, 720], [390, 844], [320, 844], [320, 568]]) {
    for (const theme of ['dark', 'light']) {
      await page.setViewportSize({ width, height });
      await page.evaluate(t => document.documentElement.dataset.theme = t, theme);
      await settleOverview(page);
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
      await slippage.press('Enter');
      await settings.locator('.utility-popover-close').waitFor();
      assert.deepEqual(await settings.evaluate(node => {
        const { opacity, pointerEvents } = getComputedStyle(node);
        return [opacity, pointerEvents];
      }), ['1', 'auto'], 'open slippage settings are visible and interactive');
      if (width === 1440 || height === 568) {
        for (const value of ['1', '0.1', '0.5']) {
          const preset = settings.getByRole('button', { name: value + '%', exact: true });
          await preset.press('Enter');
          await settleOverview(page);
          assert.equal(await preset.getAttribute('aria-pressed'), 'true');
          assert.equal(await settings.locator('input[type="range"]').inputValue(), value);
        }
      }
      await settings.getByRole('button', { name: 'Close', exact: true }).click();
      assert.ok(await slippage.evaluate(node => node === document.activeElement));
      await page.locator('#swap-amount').fill('1');
      await review.click();
      assert.equal(await page.locator('#swap-refund').count(), 0);
      assert.ok(await button('Get deposit address').isDisabled(), 'deposit needs explicit consent');
      const checkGround = (width === 390 && height === 844) || (width === 320 && height === 568);
      if (checkGround) await assertReviewGround(nearReview, 'top', `${width}x${height} ${theme}`);
      const size = height === 568 ? `${width}x${height}` : width;
      await page.screenshot({ path: resolve(output, `swap-review-${size}-${theme}.png`) });
      if (checkGround) {
        await assertReviewGround(nearReview, 'bottom', `${width}x${height} ${theme}`);
        await page.screenshot({ path: resolve(output, `swap-review-${size}-${theme}-bottom.png`) });
      }
      await page.keyboard.press('Escape');
      assert.equal(await route.getAttribute('aria-label'), 'Confidential NEAR Intents');
      assert.ok(!(await page.locator('.swap-composer').evaluate(node => node.inert)));
      await privacy.click();
      await page.locator('.swap-privacy-stop').nth(2).click();
      assert.ok(await page.getByRole('heading', { name: 'Confidential routing inside NEAR Intents' }).isVisible());
      await page.screenshot({ path: resolve(output, `swap-confidential-${size}-${theme}.png`), fullPage: true });
      await privacy.click();
    }
  }
  await page.setViewportSize({ width: 320, height: 400 });
  await page.evaluate(() => { document.documentElement.style.fontSize = '200%'; });
  assert.equal(await page.locator('.swap-titleline .swap-context-tag').innerText(), 'Mainnet swap');
  await privacy.click();
  await page.locator('.swap-privacy-stop').nth(2).click();
  const explainer = page.locator('.swap-privacy-explainer');
  assert.ok(await explainer.evaluate(n => n.scrollWidth <= n.clientWidth + 1), 'privacy at 200%');
  await explainer.locator('.swap-privacy-more').press('Enter');
  const refundHelp = page.locator('.swap-privacy-access');
  await refundHelp.locator('summary').press('Enter');
  assert.match(await refundHelp.innerText(), /public fee address|public Solana address/);
  await page.keyboard.press('Escape');
  await privacy.click();
  await button('Quote details').click();
  const hops = page.locator('.swap-details-route');
  assert.equal(await hops.locator('li').count(), 3);
  assert.match(await hops.innerText(), /Pay · SOL.*\s+Via NEAR Intents\s+Receive · ZEC/);
  await page.keyboard.press('Escape');
  const editor = page.locator('#swap-amount');
  await editor.fill('0');
  assert.equal(await editor.getAttribute('aria-invalid'), 'true');
  await editor.fill('1');
  await review.click();
  assert.ok(await nearReview.evaluate(n => n.scrollWidth <= n.clientWidth + 1), 'review at 200%');
  const payout = nearReview.locator('.swap-review-address summary').first();
  const fragment = await payout.innerText();
  assert.ok((await payout.getAttribute('aria-label')).includes(fragment));
  await payout.press('Enter');
  assert.ok(await nearReview.getByText('u1' + 'q'.repeat(105), { exact: true }).isVisible());
  await page.keyboard.press('Escape');
  for (const [side, current] of [['pay', 'SOL'], ['receive', 'ZEC']]) {
    await button('Choose asset to ' + side).click();
    const picker = page.getByRole('dialog');
    const search = picker.getByRole('searchbox');
    assert.match(await picker.locator('.swap-asset-choice[aria-pressed=true]').innerText(), new RegExp(current));
    assert.ok(await picker.evaluate(n => n.scrollWidth <= n.clientWidth + 1), 'picker at 200%');
    await search.fill('Solana USDC');
    assert.equal(await picker.locator('.swap-asset-choice').count(), 1);
    await search.fill('usd coin solana');
    assert.equal(await picker.locator('.swap-asset-choice').count(), 1);
    await search.fill('no matching asset');
    assert.equal(await picker.getByRole('status').innerText(), 'No assets match your search.');
    await button('Clear search').press('Enter');
    assert.ok(await search.evaluate(n => n === document.activeElement && !n.value));
    assert.equal(await picker.locator('.swap-asset-choice').count(), 3);
    await page.keyboard.press('Escape');
  }
  await page.evaluate(() => document.documentElement.style.removeProperty('font-size'));
  await button('Choose asset to receive').click();
  await button('USDC on Solana').click();
  assert.ok(await page.getByText('SOL to USDC is available for estimates only.').isVisible());
  const estimate = button('Review estimate');
  const reviewSizes = [[1440, 900], [390, 844], [320, 568]];
  for (const [width, height] of reviewSizes) for (const theme of ['dark', 'light']) {
    await page.setViewportSize({ width, height });
    await page.evaluate(theme => { document.documentElement.dataset.theme = theme; }, theme);
    await page.locator('#swap-amount').fill('1');
    await estimate.click();
    const estimateReview = page.getByRole('dialog', { name: 'Review estimate', exact: true });
    const minimum = estimateReview.locator('.swap-detail-row').filter({ hasText: 'Estimated minimum' });
    assert.match(await minimum.locator('dd').innerText(), /^\d+(?:\.\d+)? USDC$/);
    assert.ok(await estimateReview.getByText('Public withdrawal and payout', { exact: true }).isVisible());
    assert.equal(await estimateReview.locator('input, textarea, [data-key="swap-open"]').count(), 0,
      'an estimate has no recipient collection, consent or execution action');
    assert.deepEqual(await page.evaluate(() => globalThis.swapFlowFixture.attempts), { payments: 0, quotes: 0 });
    await page.screenshot({ path: resolve(output, `usdc-estimate-only-${width}-${theme}.png`) });
    await page.keyboard.press('Escape');
    assert.ok(await estimate.evaluate(node => node === document.activeElement), 'Escape returns to the estimate trigger');
  }

  await page.evaluate(() => globalThis.swapFlowFixture.enableUsdc());
  const liveReview = page.getByRole('dialog', { name: 'Review swap', exact: true });
  const recipient = liveReview.getByRole('textbox', { name: 'USDC recipient on Solana Mainnet' });
  const consent = liveReview.getByRole('checkbox', { name: /I choose public NEAR Intents routing/ });
  const liveQuote = liveReview.getByRole('button', { name: 'Get live quote', exact: true });
  const liveError = liveReview.getByRole('alert').filter({ hasText: /live quote is temporarily unavailable/ });
  const addresses = await page.evaluate(() => ({ recipient: globalThis.swapFlowFixture.receiving, refund: globalThis.swapFlowFixture.refund }));
  let quotes = 0;
  for (const [width, height] of reviewSizes) {
    await page.setViewportSize({ width, height });
    await page.evaluate(() => globalThis.swapFlowFixture.failNextPreview());
    const amount = page.locator('#swap-amount');
    await amount.fill(width === 390 ? '2' : '1.5');
    const refresh = button('Refresh quote');
    await refresh.waitFor();
    assert.ok(await review.isDisabled(), 'the estimate error stops review');
    assert.equal(await amount.getAttribute('aria-invalid'), 'false', 'a provider outage is not a field error');
    await refresh.click();
    await review.click();
    assert.equal(await amount.inputValue(), width === 390 ? '2' : '1.5');
    assert.ok(await liveReview.evaluate(node => node.scrollWidth <= node.clientWidth + 1),
      `${width}px: the public review fits without horizontal scrolling`);
    assert.ok(await liveReview.getByText('Public withdrawal and payout', { exact: true }).isVisible());
    assert.equal(await consent.isChecked(), false, 'public routing requires explicit consent');
    assert.ok(await liveQuote.isDisabled(), 'live review also requires a recipient');
    await recipient.fill(addresses.refund);
    await consent.check();
    assert.ok(await liveQuote.isDisabled(), 'the refund address is not the receiving address');
    await recipient.fill(addresses.recipient);
    assert.equal(await consent.isChecked(), false, 'editing the destination resets consent');
    assert.ok(await liveQuote.isDisabled(), 'the recipient alone cannot request a quote');
    assert.deepEqual(await page.evaluate(() => globalThis.swapFlowFixture.attempts),
      { payments: 0, quotes });
    await consent.check();
    for (let attempt = 0; attempt < 2; attempt++) {
      await liveQuote.click();
      await liveError.waitFor();
      assert.ok(await liveQuote.isEnabled(), 'the failed live quote can be retried in place');
      assert.equal(await recipient.inputValue(), addresses.recipient);
      assert.deepEqual(await page.evaluate(() => globalThis.swapFlowFixture.attempts),
        { payments: 0, quotes: ++quotes });
    }
    await page.keyboard.press('Escape');
    await liveReview.waitFor({ state: 'detached' });
  }

  const deposit = page.locator('#swap-deposit');
  const propose = deposit.getByRole('button', { name: 'Propose private SOL withdrawal', exact: true });
  const unknown = deposit.getByText('Payment proposal outcome unknown. Check Approvals and this swap before making another payment.', { exact: true });
  let payments = 0;
  for (const [width, height] of reviewSizes) for (const theme of ['dark', 'light']) {
    await page.setViewportSize({ width, height });
    await page.evaluate(theme => {
      document.documentElement.dataset.theme = theme;
      globalThis.swapFlowFixture.trackPrivateSol();
    }, theme);
    await propose.click();
    await unknown.waitFor();
    assert.equal(await unknown.getAttribute('role'), 'status');
    assert.ok(await propose.isDisabled(), 'an uncertain proposal cannot be repeated from this screen');
    assert.ok(await deposit.getByText('Deposit address for reference', { exact: true }).isVisible());
    assert.match(await deposit.locator('[aria-current="step"]').innerText(), /Check wallet proposal/);
    assert.match(await deposit.locator('.swap-deposit-status').innerText(), /provider is still waiting for a deposit/);
    assert.equal(await deposit.getByText('Synthetic ambiguous payment response', { exact: false }).count(), 0);
    payments++;
    assert.deepEqual(await page.evaluate(() => globalThis.swapFlowFixture.attempts), { payments, quotes });
    await unknown.scrollIntoViewIfNeeded();
    await page.screenshot({ path: resolve(output, `proposal-outcome-unknown-${width}-${theme}.png`) });
  }
  assert.match(await deposit.innerText(), /Receipt saved in this browser.*Resume tracking/);
  await button('Return to open swap').press('Enter');
  assert.ok(await deposit.evaluate(n => document.activeElement === n));
  await deposit.getByRole('button', { name: 'Hide tracking', exact: true }).click();
  await deposit.waitFor({ state: 'hidden' });
  const saved = page.getByRole('region', { name: 'Saved swaps' });
  assert.ok(await saved.getByText(/Payment proposal outcome unknown/).isVisible());
  assert.ok(await saved.getByText(/Provider was waiting for a deposit/).isVisible());
  assert.ok(await saved.getByRole('button', { name: /^Resume tracking · SOL to ZEC/ }).isEnabled());

  await page.evaluate(() => globalThis.swapFlowFixture.trackPrivateSol(true));
  await propose.click();
  await unknown.waitFor();
  await deposit.getByRole('button', { name: 'Hide details', exact: true }).click();
  assert.ok(await unknown.isVisible(), 'collapsing tracking preserves the uncertain proposal notice');
  assert.ok(await deposit.getByText('The provider is still waiting for a deposit.', { exact: true }).isVisible());
  assert.equal(await propose.count(), 0);
  await deposit.getByRole('button', { name: 'View swap details', exact: true }).click();
  assert.ok(await unknown.isVisible() && await propose.isDisabled());
  assert.deepEqual(await page.evaluate(() => globalThis.swapFlowFixture.attempts), { payments: payments + 1, quotes });
  assert.deepEqual(errors, []);
  console.log(`${browserName}: payment layouts, public consent, quote retries and proposal uncertainty passed.`);
} finally { await browser.close(); }
