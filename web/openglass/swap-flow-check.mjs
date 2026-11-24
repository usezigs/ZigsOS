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

try {
  await overviewFixture(context, page, { messaging: true });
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
    const source = { id: 'synthetic', name: 'Everyday wallet', network: 'mainnet', live: true,
      preferredFrom: 'sol', threshold: '2 of 3 devices', payout: { address: 'u1' + 'q'.repeat(105) },
      solGroup: { mode: 'private', refundTo: '7DYCAhqwQSKqqL1h8V1XmY1BTcMWxrASQYKNMy87jeg3',
        balanceAtomic: '1000000000', ready: () => null } };
    const swap = createSwap(source, new MockSwapProvider());
    globalThis.__messagingView = () => swap.element;
    (await import('/app-state.js')).ui.tab = 'swap';
    (await import('/app-loop.js')).draw();
  });
  const route = name => page.getByRole('radio', { name, exact: true });
  const review = button('Review swap');
  const slippage = page.locator('.swap-settings summary');
  const settings = page.locator('.swap-settings-panel');
  assert.equal(await page.getByRole('radio').count(), 2);
  assert.ok(await route('NEAR Intents').isChecked());
  for (const [width, height] of [[1440, 900], [1366, 768], [1280, 720], [390, 844], [320, 844]]) {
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
      await settings.getByRole('button', { name: 'Close', exact: true }).click();
      assert.ok(await slippage.evaluate(node => node === document.activeElement));
      await page.locator('#swap-amount').fill('1');
      await review.click();
      assert.equal(await page.locator('#swap-refund').count(), 0);
      assert.ok(await button('Get deposit address').isDisabled(), 'deposit needs explicit consent');
      await page.screenshot({ path: resolve(output, `swap-review-${width}-${theme}.png`) });
      await page.keyboard.press('Escape');
      await route('Confidential NEAR Intents').check();
      assert.ok(await page.getByText('Pending final approval from NEAR', { exact: true }).isVisible());
      assert.ok(await page.locator('.swap-composer').evaluate(node => node.inert));
      await page.locator('.swap-privacy-stop').nth(2).click();
      assert.ok(await page.getByRole('heading', { name: 'Confidential routing is pending' }).isVisible());
      await page.screenshot({ path: resolve(output, `swap-confidential-${width}-${theme}.png`), fullPage: true });
      await route('NEAR Intents').check();
    }
  }
  await button('Choose asset to receive').click();
  await button('USDC on Solana').click();
  assert.ok(await page.getByText('USDC swaps are currently available for estimates only.').isVisible());
  assert.ok(await review.isDisabled());
  assert.deepEqual(errors, []);
  console.log(`${browserName}: payment layouts, NEAR Intents review, confidential privacy and USDC selection passed.`);
} finally { await browser.close(); }
