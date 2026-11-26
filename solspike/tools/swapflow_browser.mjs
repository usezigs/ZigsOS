// Uses the real swap view and encrypted receipt store with an isolated provider and wallet.
import assert from 'node:assert/strict';
import { resolve } from 'node:path';
import { browserName, browserOutput, launchTestBrowser } from '../harness/browser-test.mjs';

const origin = 'http://127.0.0.1:' + (process.env.ZIGS_SWAP_PORT || 8856);
const output = browserOutput('swapflow-' + browserName, process.env.ZIGS_SWAP_OUTPUT);
const browser = await launchTestBrowser();
try {
  const context = await browser.newContext({ reducedMotion: 'reduce' });
  const unexpected = [], errors = [];
  const allowFixtureOnly = route => {
    const request = route.request(), url = new URL(request.url());
    if (url.origin === origin && request.method() === 'GET' && !url.pathname.startsWith('/near/')) {
      return route.continue();
    }
    unexpected.push(url.pathname);
    return route.abort();
  };
  await context.route('**/*', allowFixtureOnly);
  const page = await context.newPage();
  page.setDefaultTimeout(12000);
  page.on('pageerror', error => errors.push(error.message));
  const button = name => page.getByRole('button', { name, exact: true });
  const route = name => page.getByRole('radio', { name, exact: true });
  const review = button('Review swap');
  const getDeposit = button('Get deposit address');
  const tracker = page.locator('#swap-deposit');
  const story = page.locator('.swap-privacy-explainer');

  async function open(scenario, width = 1440, theme = 'dark') {
    await page.setViewportSize({ width, height: width < 600 ? 844 : 900 });
    await page.goto(origin + '/__swap_fixture__?scenario=' + scenario + '&theme=' + theme);
    await page.waitForFunction(() => window.swapHarnessReady);
    await page.evaluate(() => document.fonts.ready);
  }
  async function capture(name) {
    await page.evaluate(() => window.zigsGlass.flush());
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1),
      name + ' fits the viewport');
    await page.screenshot({ path: resolve(output, name + '.png'), fullPage: true });
  }
  async function quote() {
    await page.getByRole('textbox', { name: 'Amount you pay', exact: true }).fill('0.1');
    await page.waitForFunction(() => window.swapFixture.model.value.phase === 'QUOTE_READY');
  }
  async function deposit() {
    await quote();
    await review.click();
    assert.ok(await getDeposit.isDisabled(), 'deposit requires public routing consent');
    await page.locator('#swap-agree').check();
    await getDeposit.click();
    await tracker.waitFor();
    const checked = await page.evaluate(() => {
      const { context, requests, model } = window.swapFixture;
      const { from, swap } = model.value.live;
      return { routing: swap.confidentiality, requested: requests.at(-1).recipient,
        received: swap.recipient,
        walletAddress: from === 'zec' ? context.zec.recipient : context.payout.address };
    });
    assert.equal(checked.routing, 'public');
    assert.equal(checked.requested, checked.walletAddress);
    assert.equal(checked.received, checked.walletAddress);
  }

  async function checkCompactSettings(width) {
    if (width !== 320) return;
    const settings = page.locator('.swap-settings > summary');
    await settings.press('Enter');
    await button('1%').click();
    assert.equal(await button('1%').getAttribute('aria-pressed'), 'true');
    await button('0.5%').click();
    await settings.press('Enter');
    await page.waitForFunction(() => window.swapFixture.model.value.phase === 'QUOTE_READY');
  }

  for (const width of [1440, 390, 320]) for (const theme of ['dark', 'light']) {
    await open('private', width, theme);
    assert.equal(await page.getByRole('radio').count(), 2);
    assert.ok(await route('NEAR Intents').isChecked());
    await quote();
    assert.doesNotMatch(await page.locator('.swap-composer').innerText(),
      /Receive to|Estimated time|Test quote|Public deposit on Solana|Reverse/);
    await checkCompactSettings(width);
    await page.evaluate(() => document.activeElement.blur());
    await capture('near-' + width + '-' + theme);
    await review.click();
    const reviewHeading = page.getByRole('heading', { name: 'Review swap', exact: true });
    await reviewHeading.waitFor();
    assert.ok(await getDeposit.isDisabled());
    const dialog = page.getByRole('dialog', { name: 'Review swap' });
    assert.ok(await dialog.getByText('2 of 3 device approvals', { exact: true }).isVisible());
    const routeAddress = dialog.locator('.swap-review-address').first();
    await routeAddress.locator('summary').focus();
    await page.keyboard.press('Enter');
    assert.match(await routeAddress.locator('.swap-deposit-address').innerText(), /^u1q{105}$/);
    await page.keyboard.press('Enter');
    assert.ok(await routeAddress.locator('.swap-deposit-address').isHidden());
    await dialog.getByText('Rate, fees and slippage', { exact: true }).click();
    assert.ok(await dialog.getByText('Provider fees', { exact: true }).isVisible());
    await dialog.getByText('Rate, fees and slippage', { exact: true }).click();
    assert.ok(await dialog.evaluate(node => node.scrollWidth <= node.clientWidth + 1));
    await reviewHeading.focus();
    await dialog.evaluate(node => { node.scrollTop = 0; });
    await page.screenshot({ path: resolve(output, 'review-' + width + '-' + theme + '.png') });
    await page.keyboard.press('Escape');
    await route('Confidential NEAR Intents').check();
    assert.ok(await page.getByText('Pending final approval from NEAR',
      { exact: true }).isVisible());
    assert.ok(await page.locator('.swap-composer').evaluate(node => node.inert));
    const called = await page.evaluate(() => window.swapFixture.requests);
    assert.equal(called.length, 0, 'browsing confidential privacy opens no routes');
    await page.locator('.swap-privacy-stop').nth(2).click();
    await page.getByRole('heading', { name: 'Confidential routing is pending' }).waitFor();
    assert.match(await story.innerText(), /NEAR would still see/);
    await capture('confidential-' + width + '-' + theme);
    await route('NEAR Intents').check();
    assert.ok(await review.isEnabled(), 'returning to NEAR Intents preserves the estimate');
  }

  for (const side of ['receive', 'pay']) {
    await open('private');
    await button('Choose asset to ' + side).click();
    await button('USDC on Solana').click();
    await quote();
    if (side === 'receive') {
      const estimate = button('Review estimate');
      const dialog = page.getByRole('dialog', { name: 'Review estimate' });
      await estimate.click();
      assert.ok(await dialog.getByText('Estimated minimum', { exact: true }).isVisible());
      assert.ok(await dialog.getByText('Public withdrawal and payout',
        { exact: true }).isVisible());
      assert.equal(await getDeposit.count(), 0);
      const recipient = dialog.getByLabel('Proposed Solana recipient (optional)');
      await dialog.getByText('Rate, fees and slippage', { exact: true }).focus();
      await page.keyboard.press('Tab');
      assert.ok(await recipient.evaluate(el => el === document.activeElement));
      await recipient.fill('invalid address');
      assert.equal(await recipient.getAttribute('aria-invalid'), 'true');
      await recipient.fill('7DYCAhqwQSKqqL1h8V1XmY1BTcMWxrASQYKNMy87jeg3');
      assert.equal(await recipient.getAttribute('aria-invalid'), 'false');
      await page.keyboard.press('Escape');
      assert.ok(await estimate.evaluate(el => el === document.activeElement));
      await estimate.click();
      assert.equal(await recipient.inputValue(), '');
      await page.evaluate(() => {
        const { model } = window.swapFixture;
        model.stale('Refresh the estimate.');
      });
      assert.equal(await dialog.count(), 0);
      assert.ok(await page.getByRole('textbox', { name: 'Amount you pay', exact: true })
        .evaluate(el => el === document.activeElement));
    } else {
      assert.ok(await page.getByText('USDC swaps are currently available for estimates only.')
        .isVisible());
      assert.ok(await review.isDisabled());
    }
    assert.deepEqual(await page.evaluate(() => window.swapFixture.requests), []);
  }
  await open('testnet');
  await quote();
  assert.ok(await review.isDisabled());
  assert.ok(await page.getByText('Open a mainnet wallet to swap.').isVisible());

  await open('usdc-live', 320, 'light');
  const claims = await page.evaluate(async () => {
    const { context } = window.swapFixture;
    const address = '6DYCAhqwQSKqqL1h8V1XmY1BTcMWxrASQYKNMy87jeg3';
    return Promise.all([
      context.journal.claimWithdrawal(context.id, address),
      context.journal.claimWithdrawal(context.id, address),
    ]);
  });
  assert.deepEqual(claims.sort(), [false, true], 'only one browser claim can reserve a deposit');
  await button('Choose asset to receive').click();
  await button('USDC on Solana').click();
  await quote();
  await review.click();
  const usdcReview = page.getByRole('dialog', { name: 'Review swap' });
  await page.evaluate(() => window.swapFixture.model.stale('Refresh the estimate.'));
  assert.equal(await usdcReview.count(), 0, 'live review closes on estimate expiry');
  assert.ok(await page.getByRole('textbox', { name: 'Amount you pay', exact: true })
    .evaluate(el => el === document.activeElement));
  await button('Refresh quote').click();
  await page.waitForFunction(() => window.swapFixture.model.value.phase === 'QUOTE_READY');
  await review.click();
  const liveQuote = button('Get live quote');
  const usdcRecipient = usdcReview.getByLabel('USDC recipient on Solana Mainnet');
  const payoutAddress = '9DYCAhqwQSKqqL1h8V1XmY1BTcMWxrASQYKNMy87jeg3';
  await usdcRecipient.fill(payoutAddress);
  assert.ok(await liveQuote.isDisabled());
  await page.locator('#swap-agree').check();
  assert.ok(await liveQuote.isEnabled());
  await usdcRecipient.fill('invalid address');
  await usdcRecipient.fill(payoutAddress);
  assert.ok(await liveQuote.isDisabled(), 'changing the recipient clears route consent');
  await page.locator('#swap-agree').check();
  await liveQuote.click();
  await tracker.getByRole('heading', { name: 'Private SOL → public USDC' }).waitFor();
  assert.ok(await tracker.getByText('SOL deposit to NEAR Intents', { exact: true }).isVisible());
  assert.ok(await tracker.getByText(payoutAddress, { exact: true }).isVisible());
  assert.equal(await page.evaluate(() => window.swapFixture.requests[0].to), 'usdc');
  assert.equal(await page.evaluate(() => window.swapFixture.requests[0].recipient), payoutAddress);
  const proposeUsdc = button('Propose private SOL withdrawal');
  await page.waitForFunction(() => !document.querySelector('[data-key="swap-propose"]').disabled);
  await page.evaluate(() => window.swapFixture.routing('basic'));
  assert.ok(await proposeUsdc.isDisabled(), 'mismatching provider route blocks withdrawal');
  await page.evaluate(() => window.swapFixture.routing('public'));
  await proposeUsdc.click();
  await tracker.getByText(/1 of 2 device approvals/).waitFor();
  assert.ok(await proposeUsdc.isDisabled(), 'submitted proposal cannot be repeated');
  await page.evaluate(() => window.swapFixture.status('SUCCESS'));
  await tracker.getByText(/Provider reports USDC payout sent/).waitFor();
  assert.doesNotMatch(await tracker.innerText(), /shielded ZEC/i);
  await capture('usdc-live-payout');
  await page.reload();
  await page.waitForFunction(() => window.swapHarnessReady);
  await tracker.getByText(/Provider reports USDC payout sent/).waitFor();
  assert.deepEqual(await page.evaluate(() => window.swapFixture.requests), []);

  await open('private');
  await quote();
  await review.click();
  await page.locator('#swap-agree').check();
  assert.ok(await getDeposit.isEnabled());
  await page.evaluate(() => {
    const { setContext, context } = window.swapFixture;
    setContext({ ...context, id: 'other-synthetic-wallet', payout: { address: 'u1' +
      'p'.repeat(105) } });
  });
  assert.equal(await page.getByRole('dialog', { name: 'Review swap' }).count(), 0);
  assert.deepEqual(await page.evaluate(() => window.swapFixture.requests), []);

  await open('private');
  await deposit();
  const propose = button('Propose private SOL withdrawal');
  const live = () => window.swapFixture.model.value.live;
  await page.evaluate(() => window.swapFixture.routing('basic'));
  assert.ok(await propose.isDisabled(), 'a provider mode mismatch blocks funding');
  await page.evaluate(() => window.swapFixture.routing('public'));
  await propose.click();
  await tracker.getByText(/1 of 2 device approvals/).waitFor();
  assert.ok(await propose.isDisabled(), 'a second payment cannot be proposed');
  await page.evaluate(() => window.swapFixture.status('PROCESSING'));
  await tracker.getByText('Status: Swapping.', { exact: true }).waitFor();
  await page.evaluate(() => window.swapFixture.status('SUCCESS'));
  await tracker.getByText(/Waiting for your wallet to detect and confirm/).waitFor();
  await page.evaluate(() => window.swapFixture.receipt({ amount: '20000000', confirmed: true,
    meetsMinimum: true }));
  await tracker.getByText(/Shielded ZEC received and confirmed in this wallet/).waitFor();
  await capture('near-confirmed');
  await page.reload();
  await page.waitForFunction(() => window.swapHarnessReady);
  await tracker.getByText(/Provider reports payout sent/).waitFor();
  assert.ok(await page.evaluate(live), 'the wallet reloads the encrypted receipt');
  assert.deepEqual(await page.evaluate(() => window.swapFixture.requests), [],
    'tracking never opens a new deposit');

  await open('plain');
  await button('Choose asset to pay').click();
  await button('ZEC on Zcash · Switch to ZEC → SOL').click();
  await deposit();
  await button('Review deposit payment').click();
  assert.equal(await page.evaluate(() => window.swapFixture.zecProposals), 1);
  await page.evaluate(() => window.swapFixture.status('REFUNDED'));
  await tracker.getByText(/reports a ZEC refund/).waitFor();
  await capture('near-refunded');

  await open('save-error');
  await deposit();
  assert.ok(await propose.isDisabled(), 'a failed encrypted receipt write blocks funding');
  await tracker.getByText(/Funding is paused until saving works/).waitFor();

  await open('error');
  await page.locator('#swap-amount').fill('0.1');
  await button('Refresh quote').waitFor();
  assert.ok(await review.isDisabled(), 'quote failure blocks review');
  await open('quotes');
  await quote();
  assert.ok(await page.getByText('Swap execution is unavailable on this server.').isVisible());
  assert.ok(await review.isDisabled());

  const motionContext = await browser.newContext({
    viewport: { width: 1440, height: 900 }, reducedMotion: 'no-preference',
  });
  await motionContext.route('**/*', allowFixtureOnly);
  const motionPage = await motionContext.newPage();
  motionPage.on('pageerror', error => errors.push(error.message));
  await motionPage.goto(origin + '/__swap_fixture__?theme=dark');
  await motionPage.waitForFunction(() => window.swapHarnessReady);
  await motionPage.getByRole('radio', { name: 'Confidential NEAR Intents', exact: true }).check();
  const motionStory = motionPage.locator('.swap-privacy-explainer');
  await motionPage.waitForFunction(() => document.querySelector('.swap-privacy-explainer').dataset
    .chapter === '1');
  await motionPage.getByRole('button', { name: 'Pause explainer', exact: true }).click();
  await motionPage.waitForTimeout(4300);
  assert.equal(await motionStory.getAttribute('data-chapter'), '1', 'pause stops autoplay');
  await motionPage.locator('.swap-privacy-stop').nth(3).click();
  assert.equal(await motionStory.getAttribute('data-chapter'), '3',
    'paused diagrams still allow manual navigation');
  assert.deepEqual(unexpected, []);
  assert.deepEqual(errors, []);
  console.log(browserName +
    ': route layout, USDC, consent, both deposit paths, recovery, failures and animation passed');
} finally {
  await browser.close();
}
