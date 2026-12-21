// Real artwork, chart and Swap renderers with public/synthetic state. No external requests or funds.
import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { browserOutput, launchTestBrowser } from '../../solspike/harness/browser-test.mjs';
import { overviewFixture, settleOverview } from '../../solspike/harness/overview-redesign-fixture.mjs';
process.chdir(fileURLToPath(new URL('../../', import.meta.url)));
const output = browserOutput('identity-overview'), checks = [], errors = [];
const browser = await launchTestBrowser();
const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, colorScheme: 'dark', reducedMotion: 'reduce' });
const page = await context.newPage(); page.setDefaultTimeout(20000);
page.on('pageerror', error => errors.push(error.message));
const check = (pass, label) => { assert.ok(pass, label); checks.push(label); };
const settle = async () => { await settleOverview(page); await page.waitForTimeout(80); };
const capture = name => page.screenshot({ path: resolve(output, name + '.png'), fullPage: true });
async function marbles() {
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.evaluate(async () => {
    const { walletMarble } = await import('/wallet-marble.js');
    const { el } = await import('/app-dom.js');
    const { FLOW_FIXTURES } = await import('/dev/metal-orbs/flow-fixtures.js');
    const draw = () => el('div', { class: 'page', style: 'display:flex;gap:32px;align-items:center;min-height:300px' },
      ...[32, 64, 192].map(size => walletMarble(FLOW_FIXTURES.everyday.zcash, { size })),
      walletMarble(FLOW_FIXTURES.ember.zcash, { size: 192 }));
    globalThis.__messagingView = draw;
    (await import('/app-loop.js')).draw();
  });
  await page.waitForFunction(() => document.querySelectorAll('.wallet-marble[data-motion=playing]').length === 4);
  const pixels = () => page.locator('.wallet-marble canvas').evaluateAll(nodes => nodes.map(n => n.toDataURL()));
  // Wait for a new painted frame, including after remounting the canvas on a redraw.
  const expectMotion = async (previous, label) => {
    await page.waitForFunction(values => {
      const canvases = document.querySelectorAll('.wallet-marble canvas');
      return canvases.length === values.length && values.every((value, i) => canvases[i].toDataURL() !== value);
    }, previous, { polling: 100 });
    checks.push(label);
  };
  await expectMotion(await pixels(), 'every visible marble animates automatically');
  check(await page.locator('button.wallet-marble,.wallet-marble-control,.wallet-marble>.openglass-backdrop-slot').count() === 0,
    'marbles have no playback control or glass box');
  check(await page.locator('.wallet-marble canvas').evaluateAll(nodes => nodes.every(n => {
    const c = n.getContext('2d');
    return c.getImageData(0, 0, 1, 1).data[3] === 0;
  })), 'all marble canvases have transparent corners');
  const labels = await page.locator('.wallet-marble:has(canvas)').evaluateAll(nodes => nodes.map(n => n.dataset.identityRarity));
  check(labels[0] === labels[1] && labels[1] === labels[2], 'the same wallet keeps the same rarity at every size');
  check(labels.every(label => /^(Common|Uncommon|Rare|Epic) Identity$/.test(label)),
    'every identity exposes a valid tier');
  await page.evaluate(async () => (await import('/app-loop.js')).draw()); await settle();
  await page.waitForFunction(() => document.querySelectorAll('.wallet-marble[data-motion=playing]').length === 4);
  await expectMotion(await pixels(), 'ordinary redraws retain live artwork');
  await page.locator('.wallet-marble').last().evaluate(n => { n.style.position = 'absolute'; n.style.top = '2000px'; });
  await page.waitForTimeout(180);
  const offscreen = await pixels(); await page.waitForTimeout(180);
  check(offscreen.at(-1) === (await pixels()).at(-1), 'offscreen identities stop rendering');
  await page.locator('.wallet-marble').last().evaluate(n => { n.style.position = ''; n.style.top = ''; });
  await page.waitForFunction(() => document.querySelectorAll('.wallet-marble[data-motion=playing]').length === 4);
  await expectMotion(await pixels(), 'returning identities resume automatically');
  await page.emulateMedia({ reducedMotion: 'reduce' }); await page.waitForTimeout(100);
  const still = await pixels(); await page.waitForTimeout(150);
  check(JSON.stringify(still) === JSON.stringify(await pixels()), 'reduced motion preserves a crisp still');
  await capture('transparent-marbles');
}
async function recordedDates() {
  const dates = await page.evaluate(() => {
    const props = globalThis.__chartProps;
    const start = new Date(2025, 0, 4, 9).getTime();
    const observations = Array.from({ length: 300 }, (_, index) =>
      ({ ...props.observations[0], at: start + index * 60000, value: index }));
    const now = new Date(2025, 0, 6, 9).getTime();
    observations.push({ ...props.observations[0], at: now, value: 600 });
    globalThis.__chart.update({ ...props, observations, now, range: "1D" });
    return { previous: "2025-01-04", gap: "2025-01-05" };
  });
  const view = page.locator(".portfolio-by-date");
  await view.locator("summary").press("Enter");
  const day = view.locator("input");
  const time = view.locator("select");
  const value = view.locator("output");
  await page.waitForFunction(() => document.querySelector(".portfolio-by-date output").textContent.includes("$600.00"));
  check(await day.getAttribute("min") === dates.previous, "Date search starts at the first recorded observation");
  await day.fill(dates.previous);
  await day.dispatchEvent("change");
  check(await time.locator("option").count() === 300, "All original times are available outside the sampled plot");
  await time.selectOption({ index: 123 });
  check((await value.textContent()).includes("$123.00"), "Calendar reports an original observation");
  await day.fill(dates.gap);
  await day.dispatchEvent("change");
  check(await time.isHidden() && await value.textContent() === "No balance recorded on this date.",
    "A day without observations clears the previous value");
  await view.locator("summary").press("Enter");
}

async function chart() {
  await page.evaluate(async () => {
    const { createPortfolioChart } = await import('/portfolio-chart.js');
    const { valuePortfolio } = await import('/portfolio-model.js');
    const { el } = await import('/app-dom.js');
    const now = Date.now();
    const observations = Array.from({ length: 20 }, (_, i) => {
      const at = now - (19 - i) * 60000;
      return valuePortfolio([{ asset: 'zec', amount: 2, at }], { zec: { usd: 100 + i, at } }, at).observation;
    });
    const props = { observations, current: valuePortfolio([{ asset: 'zec', amount: 2, at: now }], { zec: { usd: 119, at: now } }, now),
      now, range: '1M', loading: false, failed: true, priceError: 'not_configured', storageNote: '',
      onRange(range) { props.range = range; instance.update(props); }, onRetry() {} };
    const instance = createPortfolioChart(props);
    const host = el('div', { class: 'page overview-page', style: 'max-width:760px;padding:24px' }, instance.element);
    globalThis.__chart = instance; globalThis.__chartProps = props;
    globalThis.__messagingView = () => host;
    (await import('/app-loop.js')).draw(); instance.mount();
  });
  await settle();
  check((await page.locator('.portfolio-chart-line').getAttribute('d')).includes('C'), 'saved chart history draws during a market-service outage');
  check(await page.locator('.portfolio-retry').isHidden(), 'configuration failure has no misleading retry countdown');
  const plot = page.getByRole('slider', { name: 'Explore portfolio history' });
  await plot.focus(); await plot.press('Home');
  await page.waitForFunction(() => document.querySelector('.portfolio-chart-value').textContent === '$200.00');
  check(await page.locator('.portfolio-chart-value').textContent() === '$200.00', 'keyboard scrubbing still reads historical values');
  await plot.press('ArrowUp');
  check((await plot.getAttribute('aria-valuetext')).includes('$202.00'), 'Up reads the next observation');
  const box = await plot.boundingBox();
  await page.mouse.move(box.x + 2, box.y + box.height / 2);
  await settleOverview(page);
  await page.mouse.move(0, 0);
  await settleOverview(page);
  check((await plot.getAttribute('aria-valuetext')).includes('$202.00'),
    'Incidental mouse movement retains the keyboard selection');
  await plot.press('ArrowDown');
  check((await plot.getAttribute('aria-valuetext')).includes('$200.00'), 'Down reads the prior observation');
  await page.evaluate(() => {
    const props = globalThis.__chartProps;
    globalThis.__chart.update({ ...props, failed: false, priceError: null,
      current: { ...props.current, value: 291 } });
  });
  check(await page.getByText("Updated balance available", { exact: true }).isVisible()
    && (await plot.getAttribute("aria-valuetext")).includes("$200.00"), "Inspection keeps the selected value and flags incoming data");
  await plot.press("Escape");
  check(await page.locator(".portfolio-chart-value").textContent() === "$291.00",
    "Escape restores the most recent balance");
  const period = page.getByRole("button", { name: "1D", exact: true });
  await page.getByRole("button", { name: "1W", exact: true }).evaluate(button => { button.disabled = true; });
  await period.press("ArrowRight");
  check(await page.getByRole("button", { name: "1M", exact: true }).evaluate(node =>
    node === document.activeElement), "Range keyboard navigation skips disabled periods");
  await page.getByRole("button", { name: "1W", exact: true }).evaluate(button => { button.disabled = false; });
  const changes = await page.evaluate(async () => {
    // Let the previous key's scheduled click settle before observing a new frame.
    await new Promise(requestAnimationFrame);
    const props = globalThis.__chartProps;
    const select = props.onRange;
    const ranges = [];
    props.onRange = range => { ranges.push(range); select(range); };
    for (const key of ["ArrowRight", "End", "Home"]) {
      document.activeElement.dispatchEvent(new KeyboardEvent("keydown", { key }));
    }
    await new Promise(requestAnimationFrame);
    props.onRange = select;
    return ranges;
  });
  check(changes.join() === "1D", "Repeated range keys in one frame apply only the final period");
  await page.evaluate(() => {
    globalThis.__chart.update({ ...globalThis.__chartProps, priceError: "offline", retryAfterMs: 900 });
  });
  const retry = page.locator(".portfolio-retry");
  check(await retry.isDisabled() && await retry.textContent() === "Try again", "Retry keeps its accessible name during cooldown");
  await page.getByText("Retry available", { exact: true }).waitFor({ state: "attached" });
  check(await retry.isEnabled(), "Retry announces availability when enabled");
  await page.getByRole('button', { name: '1D', exact: true }).click();
  check(await page.getByRole('button', { name: '1D', exact: true }).getAttribute('aria-pressed') === 'true', 'chart ranges remain functional');
  await capture('chart-history');
  await recordedDates();
  await page.evaluate(async () => {
    const { valuePortfolio } = await import('/portfolio-model.js');
    const now = Date.now();
    const offsets = [12, 11, 6, 1, 0];
    const observations = offsets.map(minutes => {
      const at = now - minutes * 60000;
      return valuePortfolio([{ asset: 'zec', amount: 0, at }], {}, at).observation;
    });
    Object.assign(globalThis.__chartProps, { observations, now, range: '1D',
      current: valuePortfolio([{ asset: 'zec', amount: 0, at: now }], {}, now),
      failed: false, priceError: '' });
    globalThis.__chart.update(globalThis.__chartProps);
  });
  await settle();
  const gaps = page.locator('.portfolio-chart-gaps');
  check(await gaps.isVisible() && (await gaps.innerText()).includes('periods without comparable data'),
    'fragmented recorded history explains gaps');
  check(await page.locator('.portfolio-chart-baseline').getAttribute('d') === '',
    'no line fills a gap between equal observations');
  check((await page.locator('.portfolio-chart-line').getAttribute('d')).split('M').length === 4
    && await page.locator('.portfolio-chart-dots circle').count() === 5,
    'separate real segments and isolated observations remain distinct');
  check(await page.locator('.portfolio-chart-area').evaluate(node => getComputedStyle(node).display === 'none'),
    'fragmented history has no misleading shaded blocks');
  await capture('chart-gaps-desktop');
  await page.setViewportSize({ width: 390, height: 844 }); await settle();
  check(await gaps.isVisible() && await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
    'gap explanation fits on a phone');
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await capture('chart-gaps-phone');
  await page.evaluate(async () => {
    const { valuePortfolio } = await import('/portfolio-model.js');
    const now = Date.now();
    const current = valuePortfolio([{ asset: 'zec', amount: 1, at: now }], {}, now);
    globalThis.__chart.update({ ...globalThis.__chartProps, observations: [], current, now });
  });
  const inactive = page.locator('.portfolio-chart-plot');
  check(await inactive.getAttribute('role') === 'group' && !await inactive.getAttribute('aria-valuetext')
    && await inactive.getByText('Waiting for complete balances').isVisible(),
  'Incomplete balances expose the reason and remove stale slider values');
  await page.evaluate(() => globalThis.__chart.update(globalThis.__chartProps));
  check(await plot.getAttribute('aria-valuemax') === '4' && (await plot.getAttribute('aria-valuetext')).includes('$0.00'),
    'Recorded zero balances restore the slider and exact value');
  await page.setViewportSize({ width: 320, height: 640 });
  await page.evaluate(async () => {
    document.documentElement.style.fontSize = '200%';
    const { valuePortfolio } = await import('/portfolio-model.js');
    const now = Date.now();
    const current = valuePortfolio([{ asset: 'zec', amount: 1234567.89, at: now }],
      { zec: { usd: 100, at: now } }, now);
    globalThis.__chart.update({ ...globalThis.__chartProps, current, now, observations: [current.observation] });
  });
  await settle();
  await capture('chart-large-text');
  check(await page.locator('.portfolio-chart-value').evaluate(node => {
    const status = document.querySelector('.portfolio-chart-status');
    return node.textContent === '$123,456,789.00' && node.scrollWidth <= node.clientWidth + 1
      && node.scrollHeight <= node.clientHeight + 1
      && (!status.offsetHeight || node.getBoundingClientRect().bottom <= status.getBoundingClientRect().top);
  }), 'A large portfolio balance reflows above its status at 320px with 200% text');
  await page.evaluate(() => { document.documentElement.style.removeProperty('font-size'); });
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.evaluate(() => globalThis.__chart.destroy());
}
async function reveal() {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.evaluate(async () => {
    const { state } = await import('/app-state.js');
    const { setMe } = await import('/app-groups.js');
    const { setSecrets } = await import('/app-keystore.js');
    const { el } = await import('/app-dom.js');
    const { draw } = await import('/app-loop.js');
    const { walletReveal } = await import('/app-wallet-art.js');
    const { FLOW_FIXTURES } = await import('/dev/metal-orbs/flow-fixtures.js');
    const wallet = { ...FLOW_FIXTURES.ember.zcash, birthday: 4500000 };
    const g = { id: 'cd'.repeat(10), name: 'Ember reserve', n: 2, t: 2, version: 1, network: 'testnet' };
    setMe('synthetic');
    Object.assign(state, { g, gid: g.id, groups: [g], wallet, seats: { 1: { uid: 'synthetic', name: 'My laptop' } } });
    setSecrets({ [g.id + ':1']: { uid: 'synthetic', keyPackage: 'synthetic', checkedWallet: JSON.stringify(wallet) } });
    let continued = false;
    globalThis.__messagingView = () => el('div', { class: 'page guided-setup wallet-reveal-page' },
      continued ? el('h2', {}, 'Wallet opened') : walletReveal(g, () => { continued = true; draw(); }));
    draw();
  });
  const surface = page.locator('.wallet-reveal');
  const art = surface.locator('.wallet-leather-mark');
  const action = surface.getByRole('button', { name: 'Open wallet', exact: true });
  const scene = surface.locator('.wallet-reveal-scene');
  const code = scene.locator('.wallet-reveal-code');
  check(await action.isEnabled(), 'the wallet action is immediately available');
  await code.waitFor({ state: 'visible' });
  check(await code.getAttribute('aria-hidden') === 'true', 'illustrative code is excluded from assistive technology');
  check(await code.locator('.wallet-code-line').count() === 4, 'the reveal displays four illustrative code lines');
  check(await code.evaluate(async node => {
    const { state } = await import('/app-state.js');
    return !node.textContent.includes(state.wallet.address) && !node.textContent.includes('synthetic');
  }), 'the code scene contains no wallet address or synthetic secret');
  check(await art.getAttribute('aria-hidden') === 'true', 'wallet identity artwork is decorative');
  await art.locator('canvas').waitFor({ state: 'attached' });
  check(await art.locator('canvas').evaluate(canvas =>
    canvas.getContext('2d').getImageData(canvas.width / 2, canvas.height / 2, 1, 1).data[3] > 0),
    'the reveal paints the leather wallet');
  check(await surface.evaluate(async node => {
    const { state } = await import('/app-state.js');
    return !node.textContent.includes(state.wallet.address);
  }), 'the identity view keeps the wallet address out of its visible artwork details');
  await action.focus();
  await page.evaluate(async () => (await import('/app-loop.js')).draw());
  check(await action.evaluate(node => document.activeElement === node), 'ordinary redraws retain keyboard focus on Open wallet');
  check(await surface.evaluate(node => node.classList.contains('wallet-reveal-playing')),
    'ordinary redraws preserve the in-progress presentation');
  check(await action.evaluate(node => node.getBoundingClientRect().bottom <= innerHeight),
    'the wallet action fits on the initial desktop screen');
  await page.emulateMedia({ reducedMotion: 'reduce' });
  check(await code.isHidden() && await art.isVisible(), 'reduced motion settles immediately on the wallet without showing code');
  check(await art.evaluate(node => node.getAnimations({ subtree: true }).length === 0),
    'the leather wallet remains visible as a still with reduced motion');
  const rarity = surface.locator('.wallet-identity-rarity');
  await rarity.filter({ hasText: /artwork/ }).waitFor();
  check(await rarity.evaluate(async label => {
    const { describeWalletIdentity } = await import('/dev/metal-orbs/wallet-identity.js');
    const { FLOW_FIXTURES } = await import('/dev/metal-orbs/flow-fixtures.js');
    const { traits } = await describeWalletIdentity(FLOW_FIXTURES.ember);
    return label.textContent === traits.rarity.replace('Epic Identity', 'Elite artwork').replace('Identity', 'artwork');
  }), 'the leather artwork preserves the pre-existing rarity assignment');
  check(await surface.evaluate(node => getComputedStyle(node).backgroundColor === 'rgba(0, 0, 0, 0)'
    && getComputedStyle(node).boxShadow === 'none'), 'wallet reveal has no enclosing material box');
  await capture('wallet-reveal');
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  const info = rarity.getByRole('button');
  await info.press('Enter');
  const details = page.locator('.wallet-rarity-dialog[open]');
  await details.waitFor();
  check(await details.evaluate(node => node.contains(document.activeElement)
    && node.dataset.motionOverlay === 'review' && getComputedStyle(node).opacity === '1'
    && !node.getAnimations().length), 'focused artwork details remain stationary');
  await page.keyboard.press('Escape');
  await details.waitFor({ state: 'detached' });
  check(await info.evaluate(node => node === document.activeElement), 'artwork details restore the trigger');
  await action.press('Enter');
  await page.getByRole('heading', { name: 'Wallet opened', exact: true }).waitFor();
  check(await surface.count() === 0, 'the keyboard action leaves the identity reveal and opens the wallet');
  await page.evaluate(async () => {
    const { state } = await import('/app-state.js');
    const { setSecrets } = await import('/app-keystore.js');
    const { el } = await import('/app-dom.js');
    const { draw } = await import('/app-loop.js');
    const { walletReveal } = await import('/app-wallet-art.js');
    const { FLOW_FIXTURES } = await import('/dev/metal-orbs/flow-fixtures.js');
    const wallet = { ...FLOW_FIXTURES.everyday.zcash, birthday: 4500000 };
    const g = { id: 'ef'.repeat(10), name: 'Everyday wallet', n: 2, t: 2, version: 1, network: 'testnet' };
    Object.assign(state, { g, gid: g.id, groups: [g], wallet, seats: { 1: { uid: 'synthetic', name: 'Device 1' } } });
    setSecrets({ [g.id + ':1']: { uid: 'synthetic', keyPackage: 'synthetic', checkedWallet: JSON.stringify(wallet) } });
    globalThis.__messagingView = () => el('div', { class: 'page guided-setup wallet-reveal-page' }, walletReveal(g, () => {}));
    draw();
  });
  await page.locator('.wallet-reveal-code').waitFor({ state: 'visible' });
  await page.waitForTimeout(1500);
  check(await page.locator('.wallet-reveal-code').evaluate(node => Number(getComputedStyle(node).opacity) > 0.9),
    'the code scene is fully visible before the wallet reveal');
  await capture('wallet-reveal-code');
  await page.waitForTimeout(4800);
  check(await page.locator('.wallet-reveal-code').isHidden()
    && await page.locator('.wallet-reveal-wallet .wallet-leather-still').isVisible(),
  'the code scene finishes on the zebra wallet when motion is enabled');
  await capture('wallet-reveal-settled');
  await page.emulateMedia({ reducedMotion: 'reduce' });
}
async function swap() {
  await page.evaluate(async () => {
    const { createSwap } = await import('/app-swap.js');
    const { MockSwapProvider } = await import('/swap-model.js');
    const { ui } = await import('/app-state.js'); ui.tab = 'swap';
    const source = { id: 'synthetic-wallet', name: 'Everyday wallet', network: 'mainnet',
      preferredFrom: 'sol', solGroup: { mode: 'private', reason: 'Synthetic private wallet not funded' } };
    const view = createSwap(source, new MockSwapProvider());
    globalThis.__swap = view; globalThis.__swapSource = source;
    globalThis.__messagingView = () => view.element;
    (await import('/app-loop.js')).draw();
  });
  await settle();
  check(await page.locator('.swap-wallet-provider').isVisible(), 'Helius Privacy Rings identifies the private SOL wallet even before funding is selected');
  check(await page.locator('.swap-pane .swap-helius-credit').isVisible(),
    'the unfunded private-wallet credit stays in the SOL field');
  check(await page.locator('.swap-heading .swap-helius-credit').count() === 0,
    'the provider credit has one location rather than a duplicate header row');
  check(await page.locator('.swap-execution-option').count() === 1
    && await page.locator('.swap-execution-art > .icon-object').count() === 1
    && await page.locator('input[name="swap-execution"][aria-label="Confidential NEAR Intents"]').isChecked(),
    'the only available swap route has its sculpted icon and is selected');
  await page.getByRole('button', { name: 'What stays private?', exact: true }).click();
  for (const [width, height] of [[1440, 900], [1366, 768], [390, 844], [320, 844]]) {
    await page.setViewportSize({ width, height }); await settle();
    for (let i = 0; i < 4; i++) {
      await page.locator('.swap-privacy-stop').nth(i).click(); await settle();
      const clean = await page.locator('.swap-privacy-explainer').evaluate(node => {
        const story = node.querySelector('.swap-privacy-story').getBoundingClientRect();
        const more = node.querySelector('.swap-privacy-more').getBoundingClientRect();
        return story.bottom <= more.top + 1 && node.scrollWidth <= node.clientWidth + 1;
      });
      check(clean, width + ' privacy stage ' + i + ': copy and disclosure never overlap');
    }
    check(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), width + ' Swap has no horizontal overflow');
    await capture('swap-' + width);
  }
  await page.evaluate(() => { document.documentElement.style.fontSize = '200%'; });
  const pay = page.locator('#swap-amount');
  await pay.fill('0.123456789');
  await page.waitForFunction(() => document.querySelector('.swap-output').value !== '—');
  await settle();
  for (const input of await page.locator('.swap-amount').all()) {
    check(await input.evaluate(node => node.clientWidth > 0 && node.scrollWidth <= node.clientWidth),
      'The complete Swap amount fits at 320px and 200% text');
  }
  await pay.fill('123456789.123456789');
  await page.waitForFunction(() => document.querySelector('.swap-output').value === '246913578.24691357');
  check(await page.locator('.swap-output').evaluate(node =>
    node.textContent === node.value && node.scrollWidth <= node.clientWidth
      && node.offsetHeight > parseFloat(getComputedStyle(node).lineHeight) * 1.5),
  'An oversized estimate wraps in a single selectable output');
  const estimate = page.locator('.swap-output');
  await estimate.focus();
  for (const modifier of ['Control', 'Meta']) {
    await page.evaluate(() => getSelection().removeAllRanges());
    await page.keyboard.press(modifier + '+a');
    check(await page.evaluate(() => getSelection().toString() === '246913578.24691357'),
      modifier + '+A selects only the focused Swap estimate');
  }
  await pay.fill('00000000000000000000000000.123456789');
  await settle();
  check(await pay.evaluate(node => {
    const exact = node.nextElementSibling;
    return exact.offsetHeight && exact.textContent === node.value && exact.scrollWidth <= exact.clientWidth;
  }), 'Long decimal inputs retain the full text beside the native editor');
  await pay.fill('');
  await page.evaluate(() => { document.documentElement.style.removeProperty('font-size'); });
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  const more = page.locator('.swap-privacy-more');
  const details = page.locator('.swap-privacy-dialog');
  await more.press('Enter');
  await details.waitFor();
  check(await details.evaluate(dialog => dialog.querySelector('h2') === document.activeElement
    && !dialog.hasAttribute('data-motion-overlay-ready') && !dialog.getAnimations().length),
    'Focused privacy details open at rest');
  await page.keyboard.press('Escape');
  await details.waitFor({ state: 'hidden' });
  check(await more.evaluate(button => button === document.activeElement),
    'Closing privacy details returns to the disclosure');
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.evaluate(() => globalThis.__swap.setContext({ ...globalThis.__swapSource, solGroup: { mode: 'plain' } }));
  check(await page.locator('.swap-wallet-provider').isHidden(), 'public SOL never receives a private-wallet provider claim');
}
async function relief() {
  const panel = page.locator('#panel-overview .overview-vault-engraving');
  const layer = panel.locator('canvas');
  const requests = [];
  const record = request => {
    if (/relight\.js|onyx-normals\.webp/.test(request.url())) requests.push(request.url());
  };
  page.on('request', record);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await settle();
  const hero = page.locator('#panel-overview .overview-hero');
  if (await panel.isHidden()) {
    await hero.hover();
    check(await hero.evaluate(node => getComputedStyle(node, '::before').backgroundImage
      .includes('portfolio-fluted-zebra.png')), 'the chart uses the fluted zebra instead of relief');
    check(await layer.count() === 0 && !requests.length, 'the hidden relief loads no lighting');
    page.off('request', record);
    return;
  }
  await panel.hover();
  await settle();
  check(await panel.isVisible() && await layer.count() === 0 && !requests.length,
    'reduced motion keeps the relief still and skips optional assets');
  const capable = await page.evaluate(() => {
    if (matchMedia('(hover: none), (pointer: coarse), (update: slow), (forced-colors: active), '
      + '(prefers-reduced-transparency: reduce)').matches) return false;
    const gl = document.createElement('canvas').getContext('webgl2');
    gl?.getExtension('WEBGL_lose_context')?.loseContext();
    return !!gl;
  });
  await page.mouse.move(0, 0);
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await panel.hover();
  if (capable) {
    await layer.waitFor();
    check(await layer.count() === 1 && await layer.getAttribute('aria-hidden') === 'true',
      'one decorative lighting layer on a fine pointer');
    await page.mouse.move(0, 0);
    await layer.waitFor({ state: 'detached' });
    await panel.hover();
    await layer.waitFor();
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await layer.waitFor({ state: 'detached' });
    check(await panel.isVisible(), 'preference change releases the context and leaves the still');
  } else {
    await settle();
    check(await layer.count() === 0 && await panel.isVisible(), 'unsupported lighting keeps the still');
  }
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.mouse.move(0, 0);
  page.off('request', record);
}

async function enlargedHeader() {
  const title = page.locator('.wallet-context-header .wallet-name-line h1');
  for (const width of [320, 390, 768, 1024, 1241, 1280, 1440]) {
    const height = width === 320 ? 568 : width <= 768 ? 844 : 900;
    await page.setViewportSize({ width, height });
    await settleOverview(page);
    await title.evaluate(node => { node.textContent = 'Everyday'.repeat(5); });
    const facts = await page.evaluate(() => {
      const root = document.querySelector('.wallet-context-header');
      const labels = [...root.querySelectorAll('h1,.dashboard-network,.wallet-warning-label,'
        + '.privacy-mode-toggle,.privacy-toggle-label')];
      const sizes = labels.map(node => parseFloat(getComputedStyle(node).fontSize));
      labels.forEach((node, i) => { node.style.fontSize = sizes[i] * 2 + 'px'; });
      const inside = labels.every(el => {
        const { lineHeight, fontSize } = getComputedStyle(el);
        return el.scrollWidth <= el.clientWidth + 1 && parseFloat(lineHeight) >= parseFloat(fontSize);
      });
      const area = root.getBoundingClientRect();
      const last = Math.max(...labels.map(el => el.getBoundingClientRect().bottom));
      const next = document.querySelector('.overview-hero').getBoundingClientRect().top;
      const result = { inside, title: root.querySelector('h1').textContent.length === 40,
        width: document.documentElement.scrollWidth <= innerWidth + 1,
        last: last <= next && last <= area.bottom + 1,
        measure: root.querySelector('h1').getBoundingClientRect().width >= 132 };
      labels.forEach(node => node.style.removeProperty('font-size'));
      return result;
    });
    check(Object.values(facts).every(Boolean),
      width + ' double text retains wallet name and warnings: ' + JSON.stringify(facts));
  }
}

async function visibleWalletOptions(width) {
  const panel = page.locator('#wallet-switch-menu');
  for (const [key, suffix] of [[null, 'A'], ['ArrowDown', 'B'], ['ArrowUp', 'A']]) {
    if (key) await page.keyboard.press(key);
    await settleOverview(page);
    const visible = await panel.evaluate((menu, suffix) => {
      const row = document.activeElement;
      if (!menu.contains(row)) return false;
      const title = row.querySelector('.wallet-picker-title');
      const current = row.querySelector('.wallet-picker-selected');
      const text = title.getBoundingClientRect();
      const bounds = menu.getBoundingClientRect();
      const label = menu.querySelector('.wallet-picker-label').getBoundingClientRect();
      const box = row.getBoundingClientRect();
      const edge = y => row.contains(document.elementFromPoint(box.x + box.width / 2, y));
      const hit = document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2);
      return row.contains(hit) && title.textContent.endsWith(suffix)
        && bounds.top >= 0 && bounds.bottom <= innerHeight + 1
        && box.top >= label.bottom - 1 && box.bottom <= bounds.bottom + 1
        && edge(box.top + 2) && edge(box.bottom - 2)
        && title.scrollWidth <= title.clientWidth + 1 && menu.scrollWidth <= menu.clientWidth + 1
        && (!current || text.right <= current.getBoundingClientRect().left
          || text.top >= current.getBoundingClientRect().bottom);
    }, suffix);
    check(visible, width + ' focused option with visible suffix ' + suffix);
  }
}

async function enlargedSwitcher() {
  await page.setViewportSize({ width: 320, height: 568 });
  const trigger = page.locator('.wallet-picker-trigger').first();
  for (const name of ['Everyday'.repeat(12) + 'A', 'W'.repeat(40)]) {
    await trigger.evaluate((button, name) => {
      button.querySelector('.wallet-picker-name').textContent = name;
      button.closest('.wallet-context-header').querySelectorAll('.wallet-picker-title')
        .forEach((label, i) => { label.textContent = name.slice(0, -1) + (i ? 'B' : 'A'); });
      const labels = [...button.closest('.wallet-context-header').querySelectorAll(
        '.wallet-picker-name,.dashboard-network,.wallet-warning-label,.privacy-toggle-label,'
          + '.wallet-picker-title,.wallet-picker-meta,.wallet-picker-selected,.wallet-picker-hint')];
      labels.forEach(node => node.style.removeProperty('font-size'));
      const sizes = labels.map(node => parseFloat(getComputedStyle(node).fontSize));
      labels.forEach((node, i) => { node.style.fontSize = sizes[i] * 2 + 'px'; });
    }, name);
    await settle();
    await page.locator('.wallet-cmdk-trigger').focus();
    for (let i = 0; i < 6; i++) {
      if (await trigger.evaluate(n => n === document.activeElement)) break;
      await page.keyboard.press('Shift+Tab');
    }
    await settleOverview(page);
    const restored = () => trigger.evaluate(n => {
      const box = n.getBoundingClientRect();
      const dock = document.getElementById('tab-bar').getBoundingClientRect();
      return n === document.activeElement && box.top >= 4 && box.bottom <= dock.top - 4;
    });
    check(await restored(), 'large switcher reachable with ' + name.length + ' characters');
    await page.keyboard.press('Enter');
    await page.locator('#wallet-switch-menu').waitFor();
    await settle();
    await visibleWalletOptions(320);
    await page.keyboard.press('Escape');
    await settle();
    check(await restored(), 'Escape restores visible switcher with ' + name.length + ' characters');
  }
}

async function similarWalletNames() {
  const name = 'Everyday'.repeat(12);
  await page.evaluate(async prefix => {
    const { state } = await import('/app-state.js');
    state.g.name = prefix + 'A';
    state.groups = [state.g, { ...state.g, id: 'ad'.repeat(10), name: prefix + 'B' }];
    (await import('/app-loop.js')).draw();
  }, name);
  const trigger = page.getByRole('button', { name: 'Switch wallet', exact: true });
  for (const width of [320, 390, 768, 1024, 1240, 1241, 1366, 1440, 1920]) {
    await page.setViewportSize({ width, height: width < 600 ? 568 : 900 });
    await settleOverview(page);
    const geometry = await trigger.evaluate(button => {
      const current = button.querySelector('.wallet-picker-name');
      const search = document.querySelector('.wallet-cmdk-trigger').getBoundingClientRect();
      return current.textContent.endsWith('A') && current.scrollWidth <= current.clientWidth + 1
        && current.scrollHeight <= current.clientHeight + 1
        && document.documentElement.scrollWidth <= innerWidth + 1
        && search.width >= 44 && search.height >= 44;
    });
    check(geometry, width + ' switcher shows distinguishing suffix beside accessible Search');
    await trigger.press('Enter');
    const list = page.locator('#wallet-switch-menu');
    await list.waitFor();
    await settle();
    await visibleWalletOptions(width);
    const names = await list.locator('.wallet-picker-title').allTextContents();
    check(names.includes(name + 'A') && names.includes(name + 'B'), 'both wallet names available');
    if (width === 1440) {
      const current = list.locator('.wallet-picker-row[aria-checked="true"]');
      await page.keyboard.press('Alt+ArrowDown');
      await page.keyboard.press('Alt+ArrowDown');
      await page.locator('[role="status"]').filter({ hasText: 'is already last.' }).waitFor();
      check(await current.evaluate(row => !row.nextElementSibling && row === document.activeElement),
        'Reordering keeps the current wallet focused and announces the last position');
      await page.keyboard.press('Alt+ArrowUp');
      check(await current.evaluate(row => !row.previousElementSibling && row === document.activeElement),
        'Reversing a move restores the first wallet without opening it');
    }
    await page.keyboard.press('Escape');
    await list.waitFor({ state: 'hidden' });
  }
}

// Exercise a ready wallet with both warnings and a long name. No provider or engine calls.
async function keyboardClearance() {
  const selector = '.wallet-context-header :is(.wallet-picker-name,.dashboard-network,'
    + '.wallet-warning-label,.privacy-mode-toggle,.privacy-toggle-label)';
  for (const [width, height, scale] of [[320, 568, 1], [390, 844, 2], [768, 844, 2],
    [1280, 900, 1]]) {
    await page.setViewportSize({ width, height });
    await settle();
    await page.locator(selector).evaluateAll((nodes, scale) => {
      nodes.forEach(n => n.style.removeProperty('font-size'));
      const sizes = nodes.map(n => parseFloat(getComputedStyle(n).fontSize));
      nodes.forEach((n, i) => { n.style.fontSize = scale * sizes[i] + 'px'; });
      window.scrollTo(0, 0);
    }, scale);
    await settle();
    await page.locator('.wallet-cmdk-trigger').focus();
    const seen = new Set();
    for (let i = 0; i < 16; i++) {
      await page.keyboard.press(i < 8 ? 'Tab' : 'Shift+Tab');
      await settleOverview(page);
      const focus = await page.evaluate(() => {
        const node = document.activeElement;
        const box = node.getBoundingClientRect();
        const header = document.querySelector('.wallet-context-header');
        const dock = document.getElementById('tab-bar').getBoundingClientRect();
        const top = header.contains(node) ? 0 : Math.max(0, header.getBoundingClientRect().bottom);
        const bottom = dock.height ? dock.top : innerHeight;
        const hit = document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2);
        return { key: node.dataset.key, clear: node.contains(hit) && box.top >= top + 4
          && box.bottom <= bottom - 4, top, y: box.y, end: box.bottom, bottom };
      });
      seen.add(focus.key);
      check(focus.clear, width + ' keyboard step ' + i + ': ' + JSON.stringify(focus));
    }
    check(['receive', 'send', 'swap'].every(action => seen.has('overview-' + action)),
      width + ' keyboard visits all three actions');
  }
}

async function compactHeader() {
  const title = page.locator('.wallet-context-header .wallet-name-line h1');
  const original = await title.textContent();
  for (const width of [320, 375, 390, 600, 760, 768, 1024, 1440, 1920]) {
    const height = width === 320 ? 568 : width <= 768 ? 844 : 900;
    await page.setViewportSize({ width, height });
    for (const theme of ['light', 'dark']) {
      await page.evaluate(t => { document.documentElement.dataset.theme = t; }, theme);
      for (const value of [original, 'Everyday'.repeat(12)]) {
        await settleOverview(page);
        await title.evaluate((node, name) => { node.textContent = name; }, value);
        const facts = await page.evaluate(() => {
          const root = document.querySelector('.wallet-context-header');
          const heading = root.querySelector('.wallet-name-line h1');
          const controls = [...root.querySelectorAll('.wallet-device-warning, .privacy-mode-toggle')];
          const hit = el => {
            const box = el.getBoundingClientRect();
            const top = document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2);
            return el.contains(top);
          };
          return {
            name: heading.scrollWidth <= heading.clientWidth + 1,
            noMainnetBadge: !root.querySelector('.dashboard-network'),
            controls: controls.length >= 3 && controls.every(hit),
            width: document.documentElement.scrollWidth <= innerWidth + 1,
            clearance: root.getBoundingClientRect().bottom
              <= document.querySelector('.overview-hero').getBoundingClientRect().top + 1,
          };
        });
        check(Object.values(facts).every(Boolean),
          width + ' ' + theme + ' header and both warnings: ' + JSON.stringify(facts));
      }
    }
  }
  await title.evaluate((node, name) => { node.textContent = name; }, original);
}

async function opening() {
  // Use a verified tile and the live destination header in the synthetic wallet.
  await page.evaluate(async () => {
    const { state } = await import('/app-state.js');
    const { walletTileArt } = await import('/app-wallet-art.js');
    const { requestWalletOpening } = await import('/app-wallet-opening.js');
    const { draw } = await import('/app-loop.js');
    const source = document.createElement('button');
    source.id = 'opening-tile';
    source.style.cssText = 'position:fixed;left:20px;top:96px;z-index:9999';
    source.append(walletTileArt(state.g));
    source.onclick = event => {
      requestWalletOpening(event, state.gid, { expand: true });
      draw();
      const stage = document.querySelector('.wallet-opening-stage');
      for (const effect of stage?.getAnimations({ subtree: true }) ?? []) effect.pause();
    };
    document.body.append(source);
  });
  const tile = page.locator('#opening-tile');
  const stage = page.locator('.wallet-context-header .wallet-opening-stage');
  await tile.locator('canvas').waitFor();
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await tile.click();
  check(await stage.count() === 0, 'reduced motion opens the still');
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await tile.press('Enter');
  check(await stage.count() === 0, 'keyboard opens the still');
  await tile.click();
  check(await stage.count() === 1 && await stage.evaluate(el =>
    getComputedStyle(el).pointerEvents === 'none' && el.closest('.wallet-leather-mark')
      && !document.querySelector('#panel-overview').closest('[inert]')), 'only the header artwork lifts');
  await page.keyboard.press('Escape');
  check(await stage.count() === 0, 'Escape settles the opening');
  await tile.click();
  check(await stage.count() === 0, 'repeat entry skips the lift');
  await tile.evaluate(el => el.remove());
  await page.emulateMedia({ reducedMotion: 'reduce' });
}

async function overview() {
  await overviewFixture(context, page, { messaging: true, staticChain: true });
  await context.route('**/portfolio/prices', route => route.fulfill({ status: 503,
    contentType: 'application/json', body: JSON.stringify({ error: 'prices_not_configured' }) }));
  await page.evaluate(async () => {
    const { state, ui } = await import('/app-state.js');
    const { setSecrets, setGkeys } = await import('/app-keystore.js');
    const { signPins } = await import('/app-filter.js');
    const g = { ...state.g, network: 'mainnet' };
    const wallet = { address: 'u1' + 'q'.repeat(180), network: 'mainnet', birthday: 4500000 };
    state.seats = Object.fromEntries([1, 2, 3].map(i => [i, {
      uid: 'synthetic-device-' + i, name: 'Device ' + i, signPk: String(i).repeat(64),
    }]));
    (await import('/app-groups.js')).setMe('synthetic-device-1');
    setSecrets(Object.fromEntries([1, 2, 3].map(i => [g.id + ':' + i, { ...state.seats[i],
      version: 3, signSk: 'synthetic-not-used', keyPackage: 'synthetic-not-used', checkedWallet: JSON.stringify(wallet) }])));
    setGkeys({ [g.id]: 'synthetic-not-used' });
    (await import('/app-engine.js')).setZ({ normalizeAddress: a => a,
      secretSeal: (_key, _context, value) => value, secretOpen: (_key, _context, value) => value });
    signPins['confirmednet:' + g.id] = 'mainnet';
    Object.assign(state, { g, gid: g.id, wallet, groups: [g], pending: false });
    ui.tab = 'overview'; ui.plainServed = true;
    localStorage.removeItem('zf-portfolio-mainnet-confidential-' + g.id);
    (await import('/app-sol.js')).overviewFixtureConfidential();
    (await import('/app-chain.js')).setChain({ gid: g.id, cw: {}, balAt: Date.now(),
      bal: { spendable: 0, pending: 0, height: 5000000, tip: 5000000, max_send: 0 },
      sent: new Set(), received: [] });
    (await import('/app-loop.js')).draw();
  });
  await page.locator('.portfolio-chart').waitFor(); await settle();
  const walletMark = page.locator('.wallet-context-header .wallet-identity > .wallet-leather-mark');
  await walletMark.locator('.wallet-leather-still').waitFor();
  check(await walletMark.getAttribute('aria-hidden') === 'true'
    && await walletMark.getAttribute('data-art-state') === 'ready',
    'the verified Overview displays the still wallet as decorative artwork');
  await opening();
  check(await page.locator('.portfolio-chart-value').innerText() === '$0.00'
    && await page.locator('.portfolio-change-label').isHidden()
    && await page.locator('.portfolio-chart-plot').isVisible()
    && await page.locator('.portfolio-chart-dots circle').count() === 1
    && await page.getByRole('slider', { name: 'Explore portfolio history' }).count() === 0,
  'a verified zero shows its first recorded observation without needing market quotes');
  const warning = page.getByRole('button', { name: /^Wallet device warning · / });
  await page.locator('.wallet-context-header .wallet-leather-still').waitFor();
  check(await page.locator('.wallet-context-header .wallet-leather-still').evaluate(canvas =>
    canvas.getContext('2d').getImageData(canvas.width / 2, canvas.height / 2, 1, 1).data[3] > 0),
    'verified Overview uses the static leather art');
  check(await page.locator('#panel-overview .wallet-identity-rarity,.wallet-context-header .wallet-identity-rarity').count() === 0,
    'routine wallet UI is free of rarity labels');
  check(await warning.isVisible(), 'the mainnet share warning remains available beside the wallet name');
  const backup = page.getByRole('button', { name: 'Backup warning', exact: true });
  for (const trigger of [warning, backup]) {
    check(await trigger.evaluate(node => !node.innerText.trim() && node.title
      && node.offsetWidth >= 44 && node.offsetHeight >= 44), 'icon-only warning retains its target and tooltip');
  }
  await backup.press('Enter');
  check(await page.getByRole('button', { name: 'Save recovery file' }).isVisible(), 'backup action opens on demand');
  await page.keyboard.press('Escape');
  const shareWarning = page.locator('[id="' + await warning.getAttribute('popovertarget') + '"]');
  check(await shareWarning.isHidden(), 'the warning does not occupy an overview row');
  await warning.click();
  check(await shareWarning.isVisible() && (await shareWarning.innerText()).includes('approve Zcash payments by itself'), 'the complete warning opens on demand');
  await page.keyboard.press('Escape');
  for (const [width, height] of [[1440, 900], [1366, 768]]) for (const theme of ['dark', 'light']) {
    await page.setViewportSize({ width, height });
    await page.evaluate(t => { document.documentElement.dataset.theme = t; }, theme); await settle();
    const dimensions = await page.evaluate(() => ({ page: document.documentElement.scrollHeight, viewport: innerHeight }));
    await capture('overview-' + width + '-' + theme);
    check(dimensions.page <= dimensions.viewport + 1, width + ' ' + theme + ': overview fits without page scrolling ' + JSON.stringify(dimensions));
  }
}
try {
  await overviewFixture(context, page, { messaging: true, staticChain: true });
  await marbles(); await chart(); await reveal(); await swap(); await overview();
  await relief(); await compactHeader(); await enlargedHeader();
  await page.evaluate(async () => {
    const { state } = await import('/app-state.js');
    state.g.name = 'Operations';
    const id = 'ad'.repeat(10);
    state.groups = [{ ...state.g, movedTo: id }, { ...state.g, id, movedFrom: state.g.id }];
    (await import('/app-loop.js')).draw();
  });
  const picker = page.locator('.wallet-picker-trigger').first();
  await picker.press('Enter');
  const menu = page.locator('#wallet-switch-menu');
  await menu.waitFor();
  check(await menu.getByText('Original wallet · Replacement created').isVisible()
    && await menu.getByText('Replacement wallet', { exact: true }).isVisible(),
    'Same-name wallets expose the replacement relationship');
  check(await menu.getByText(/2 of 3 devices required/).count() === 2,
    'Both approval rules are visible before selection');
  await page.keyboard.press('Escape');
  await page.keyboard.press('Control+k');
  const search = page.locator('.command-menu-input');
  await search.fill('replacement wallet');
  check(await page.locator('.command-menu-option').count() === 1
    && (await page.locator('.command-menu-option').textContent()).includes('Replacement wallet'),
    'Command search distinguishes the successor from its original');
  await search.press('Escape');
  await similarWalletNames();
  await keyboardClearance();
  await enlargedSwitcher();
  check(errors.length === 0, 'no browser runtime errors: ' + errors.join(', '));
  console.log('Identity, chart and Swap: ' + checks.length + ' checks passed. Evidence: ' + output);
} catch (error) {
  await capture('failure');
  console.log(await page.evaluate(async () => ({ text: document.getElementById('app').innerText.slice(0, 1500),
    facts: (await import('/app-wallet-art.js')).walletArtFacts(),
    localSeats: (await import('/app-seats.js')).localSeats(),
    rarity: document.querySelector('.wallet-identity-rarity')?.outerHTML,
    identities: [...document.querySelectorAll('.wallet-marble')].map(n => ({ tier: n.dataset.identityRarity, ready: !!n._walletMarbleEntry?.descriptor })) })));
  throw error;
} finally {
  writeFileSync(resolve(output, 'report.json'), JSON.stringify({ checks, errors }, null, 2));
  await browser.close();
}
