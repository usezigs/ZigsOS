// Real presentation and native controls; synthetic public state, no signing or external requests.
import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { browserName, browserOutput, launchTestBrowser } from '../../solspike/harness/browser-test.mjs';
import { overviewFixture, settleOverview } from '../../solspike/harness/overview-redesign-fixture.mjs';
process.chdir(fileURLToPath(new URL('../../', import.meta.url)));
const output = browserOutput('finalui'), checks = [], errors = [];
const browser = await launchTestBrowser();
const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, colorScheme: 'dark', reducedMotion: 'reduce' });
await context.addInitScript(() => {
  globalThis.__setupCspViolations = [];
  document.addEventListener('securitypolicyviolation', event => {
    const { violatedDirective, blockedURI, sourceFile, lineNumber, target } = event;
    const source = sourceFile.split('/').at(-1);
    const resource = blockedURI.split('/').at(-1);
    globalThis.__setupCspViolations.push([violatedDirective, resource, source, lineNumber, target.nodeName].join(' '));
  });
});
const page = await context.newPage(); page.setDefaultTimeout(12000);
page.on('pageerror', error => errors.push(error.message));
const check = (pass, name) => { assert.ok(pass, name); checks.push(name); };
// WebKit's screenshot runner injects an inline style even on the unchanged welcome page.
const capture = async name => {
  if (browserName !== 'webkit') await page.screenshot({
    path: resolve(output, name + '.png'), fullPage: true, animations: 'disabled',
  });
};
async function settle() { await settleOverview(page); await page.waitForTimeout(80); }
async function fits(label, selector, vertical = true) {
  const result = await page.locator(selector).evaluate(node => {
    const r = node.getBoundingClientRect();
    return { horizontal: node.scrollWidth <= node.clientWidth + 1 && r.left >= -1 && r.right <= innerWidth + 1,
      vertical: r.bottom <= innerHeight + 1, bottom: r.bottom, viewport: innerHeight };
  });
  check(result.horizontal, label + ': no horizontal overflow');
  if (vertical && !result.vertical) {
    await capture('layout-failure');
    console.log(await page.locator(selector).evaluate(n => [...n.querySelectorAll('.setup-device-row,.setup-live-layout,.setup-wallet-status,.setup-connect,.testing')]
      .map(x => ({ cls: x.className, height: x.getBoundingClientRect().height, rows: getComputedStyle(x).gridTemplateRows }))));
  }
  if (vertical) check(result.vertical, label + ': fits viewport ' + JSON.stringify(result));
}
const reviewConsequences = [
  'Changing signers creates a replacement wallet. Moving Zcash requires approval under this rule.',
  'Each recovery file restores one device’s share and needs its own passphrase. You can save and check files later.',
];
async function reviewDisclosureLayouts(lines) {
  const dialog = page.getByRole('dialog', { name: 'Set up your wallet', exact: true });
  const risk = dialog.locator('.intent-review-risk');
  const action = dialog.getByRole('button', { name: 'Start wallet setup', exact: true });
  const details = dialog.locator('.setup-review-information');
  const summary = details.locator(':scope > summary');
  const deviceLabel = details.getByText('This device’s label', { exact: true });
  await risk.waitFor();
  assert.match(await risk.innerText(), /Zigs owner.*Private Solana.*move funds without your approval/);
  const expanded = [...lines, ...reviewConsequences, 'Zcash Mainnet · Private Solana Mainnet'];
  for (const [width, height] of [[1440, 900], [390, 844], [320, 568]]) for (const theme of ['dark', 'light']) {
    await page.setViewportSize({ width, height });
    await page.evaluate(t => { document.documentElement.dataset.theme = t; }, theme); await settle();
    const label = 'private review ' + width + 'x' + height + ' ' + theme;
    check(await risk.isVisible() && !await details.evaluate(node => node.open)
      && await risk.evaluate(node => Boolean(node.compareDocumentPosition(
        node.closest('.dialog-form').querySelector('[data-key="create-continue"]')
      ) & Node.DOCUMENT_POSITION_FOLLOWING)),
    label + ': upgrade authority stays visible before setup while details are collapsed');
    for (const text of expanded) {
      check(!await dialog.getByText(text, { exact: true }).isVisible(),
        label + ': supporting text starts collapsed');
    }
    await fits(label + ' dialog', '.dialog.guided-plan', false);
    await action.click({ trial: true });
    await fits(label + ' reachable action', '[data-key="create-continue"]');
    check(await summary.innerText() === 'Setup details' && !await deviceLabel.isVisible(),
      label + ': setup details keep the device label collapsed');
    await summary.press('Enter');
    check(await deviceLabel.isVisible(), label + ': setup details expand with the device label');
    for (const text of expanded) {
      check(await details.getByText(text, { exact: true }).isVisible(),
        label + ': full disclosure is available before setup');
    }
    await fits(label + ' expanded dialog', '.dialog.guided-plan', false);
    await summary.press('Enter');
  }
}
async function startSetup(target) {
  await target.evaluate(async () => {
    const { state, ui } = await import('/app-state.js');
    Object.assign(state, { g: null, gid: null, wallet: null, groups: [] });
    ui.tab = 'overview';
    const { planState } = await import('/app-plan-state.js');
    planState.campaign = { available: true, claimed: 0, reserved: 0 };
    planState.campaignAt = Date.now();
    (await import('/app-loop.js')).draw();
  });
  await target.getByRole('button', { name: 'Create a wallet', exact: true }).click();
}

async function plan() {
  await page.evaluate(async () => {
    (await import('/app-engine.js')).setZ({ normalizeAddress: a => a });
    (await import('/app-groups.js')).setDb({});
    (await import('/app-keystore.js')).setSecrets({});
  });
  await startSetup(page);
  await fits('ownership', '.intent-window');
  await page.getByRole('button', { name: 'Just Me', exact: true }).click(); await settle();
  await fits('approval rule', '.guide-step:not([hidden])');
  await page.getByRole('button', { name: 'Use this arrangement', exact: true }).press('Enter');
  await page.getByRole('heading', { name: 'Get your devices ready', exact: true }).waitFor();
  await fits('preparation', '.guide-step:not([hidden])'); await capture('protection-desktop');
  await page.getByRole('button', { name: 'Back', exact: true }).press('Enter');
  await page.getByRole('radio', { name: 'Custom configuration', exact: true }).click();
  await page.locator('#g-n').waitFor();
  check(await page.locator('input[name=g-network]').count() === 0, 'Regular wallet setup offers no network picker');
  check(await page.evaluate(async () => (await import('/app-state.js')).ui.net === 'mainnet'), 'Regular wallet setup uses Mainnet');
  await page.locator('#g-n').fill('2');
  await page.locator('#g-t-less').click();
  check(await page.locator('#g-t').inputValue() === '1', 'the approval counter allows one of two');
  const warning = page.locator('#margin-text');
  check((await warning.innerText()).includes('One device or its backup and passphrase can spend all funds.'),
    'one of two shows the spending warning');
  check(await warning.evaluate(node => {
    const text = document.createRange();
    text.selectNodeContents(node);
    return text.getClientRects().length === 1;
  }), 'the single-approval warning fits on one desktop line');
  check(!await page.locator('#g-margin-ack').isVisible(), 'one approval has no extra confirmation');
  await capture('threshold-one-of-two-desktop');
  await page.locator('#g-n-less').click();
  check(await page.locator('#g-n').inputValue() === '1', 'the device counter allows one of one');
  check((await page.locator('#margin-text').innerText()).includes('This device alone can spend all wallet funds'),
    'one of one shows the single-device warning');
  await fits('one of one desktop', '.guide-step:not([hidden])');
  await capture('threshold-one-of-one-desktop');
  await page.setViewportSize({ width: 390, height: 844 }); await settle();
  await fits('one of one mobile', '.guide-step:not([hidden])', false);
  await capture('threshold-one-of-one-mobile');
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.locator('#g-t').fill('2');
  for (const n of [2, 3, 4, 5, 6, 7]) {
    await page.locator('#g-n').fill(String(n)); await settle();
    const marks = page.locator('.guide-step:not([hidden]) .intent-rule-preview .security-node');
    check(await marks.count() === n, n + ' proposed devices appear in the configuration');
  }
  await capture('threshold-seven-desktop');
  for (const [width, height] of [[1440, 900], [1366, 768], [1280, 720], [1024, 768]]) {
    await page.setViewportSize({ width, height });
    for (const n of [2, 3, 4, 5, 6, 7]) for (const t of [...new Set([2, n])]) {
      await page.locator('#g-n').fill(String(n));
      await page.locator('#g-t').fill(String(t)); await settle();
      const row = await page.locator('.guide-step:not([hidden]) .intent-rule-preview .security-nodes').evaluate(node => {
        const rects = [...node.children].map(n => n.getBoundingClientRect());
        return rects.length > 0 && rects.every(r => Math.abs(r.top - rects[0].top) < 1)
          && node.scrollWidth <= node.clientWidth + 1;
      });
      check(row, width + ': ' + t + ' of ' + n + ' devices stay side by side under the content policy');
      const label = width + ': ' + t + ' of ' + n;
      await fits(label + ' custom rule', '.guide-step:not([hidden])', false);
      await page.getByRole('button', { name: 'Use this arrangement', exact: true }).scrollIntoViewIfNeeded();
      await fits(label + ' reachable actions', '.guide-step:not([hidden]) .setup-plan-actions');
      if (n === 2 || n === 7 && t === 2) await capture('threshold-' + t + '-of-' + n + '-' + width);
    }
  }
  await page.locator('[data-key="rule-3-2"]').click();
  await page.getByRole('button', { name: 'Use this arrangement', exact: true }).press('Enter');
  await page.getByRole('button', { name: 'Skip for now', exact: true }).click();
  await page.getByRole('button', { name: 'Continue without protection', exact: true }).click();
  await page.setViewportSize({ width: 1440, height: 900 });
  const lines = await page.evaluate(async () => (await import('/sol/net.js')).MAINNET_DISCLOSURE);
  for (const network of ['testnet', 'mainnet']) {
    await page.evaluate(async network => {
      const { ui } = await import('/app-state.js');
      ui.net = network; ui.privateServed = true; ui.createStep = 3;
      ui.createDraft = { n: 3, t: 2, name: 'Everyday wallet', sol: false, solPrivate: false };
      (await import('/app-loop.js')).draw();
    }, network);
    await settle();
    check(await page.locator('#g-sol,#g-private').count() === 0,
      network + ': automatic private Solana has no opt-in control');
    const rows = page.locator('.setup-review-summary .review-row-value');
    const names = await rows.last().innerText();
    check(network === 'mainnet' ? names === 'Zcash · Private Solana (Mainnet)'
      : names.includes('Zcash Testnet') && names.includes('Private Solana Devnet'),
    network + ': review includes both networks despite a stale private Solana opt-out');
    check(await rows.nth(1).innerText() === '2 of 3 devices',
      network + ': multi-device approval count is preserved');
    check(await page.locator('.setup-review-information').evaluate(node => !node.open),
      network + ': supporting setup details are collapsed initially');
    await capture('review-' + network);
    if (network === 'mainnet') await reviewDisclosureLayouts(lines);
    else check(await page.getByText(lines.at(-1), { exact: true }).count() === 0,
      'testnet: private Mainnet disclosure is absent');
  }
  await page.evaluate(async () => {
    (await import('/app-state.js')).ui.siteWalletOrigin = 'https://example.invalid';
    (await import('/app-loop.js')).draw();
  });
  const publicReview = page.locator('.intent-review-overview');
  await publicReview.getByText('Public Solana Mainnet', { exact: true }).waitFor();
  check(await publicReview.locator('.callout').count() === 1
    && await page.getByText(lines.at(-1), { exact: true }).count() === 0,
  'website wallet: only the public Solana callout is shown');
  await page.evaluate(async () => {
    const { ui } = await import('/app-state.js');
    ui.siteWalletOrigin = null;
    ui.createDraft = { n: 1, t: 1, ownership: 'personal' };
    (await import('/app-loop.js')).draw();
  });
  for (const width of [1440, 390, 320]) {
    await page.setViewportSize({ width, height: width === 320 ? 568 : 900 });
    await page.evaluate(() => { document.documentElement.dataset.theme = 'dark'; });
    await settle();
    await page.locator('#create-step-3').focus();
    const stage = page.locator('.setup-rail [aria-current="step"] .setup-stage-label');
    check(await stage.textContent() === 'Review wallet', width + ': progress matches the review');
    const rows = page.locator('.intent-review-facts .review-row');
    assert.deepEqual(await rows.evaluateAll(items => items.map(row =>
      [...row.querySelectorAll('.review-row-label,.review-row-value')].map(el => el.innerText))),
    [['Payment approvals', 'This device only'], ['Browser protection', 'No passkey protection'],
      ['Networks', 'Zcash · Private Solana (Mainnet)']]);
    const warning = page.locator('.intent-review-overview .callout');
    check(await warning.count() === 1 && /recovery file and passphrase/.test(await warning.innerText()),
      width + ': single device review states what recovery requires');
    await fits('solo review', '.intent-review-facts', false);
    await capture('review-solo-' + width);
  }
  for (const step of [0, 1, 2, 3]) {
    await page.evaluate(async step => {
      const { ui } = await import('/app-state.js');
      ui.createStep = step; ui.createDraft = { n: 7, t: 2, name: 'Everyday wallet', label: 'My laptop' };
      (await import('/app-loop.js')).draw();
    }, step);
    for (const width of [1440, 390, 320]) for (const theme of ['dark', 'light']) {
      await page.setViewportSize({ width, height: width < 900 ? 844 : 900 });
      await page.evaluate(t => { document.documentElement.dataset.theme = t; }, theme); await settle();
      const label = 'plan ' + step + ' ' + width + ' ' + theme;
      await fits(label, '.guide-step:not([hidden])', width >= 900 && step !== 1);
      if (width >= 900 && step === 1) await fits(label + ' actions', '.guide-step:not([hidden]) .setup-plan-actions');
      if (width === 390 && theme === 'light') await capture('plan-' + step + '-mobile');
    }
  }
  await page.keyboard.press('Escape');
}
async function guided(n, complete = false) {
  await page.evaluate(async ({ n, complete }) => {
    const { state, ui } = await import('/app-state.js');
    const { setSecrets, setGkeys } = await import('/app-keystore.js');
    const { setZ } = await import('/app-engine.js');
    const { setMe, setDb } = await import('/app-groups.js');
    const no = '12345 67890 12345 67890 12345 67890';
    const g = { id: 'ab'.repeat(10), name: 'Everyday wallet', n, t: 2, version: 1, network: 'mainnet' };
    const wallet = { address: 'u1' + 'q'.repeat(180), network: 'mainnet', birthday: 4500000 };
    const seats = Object.fromEntries(Array.from({ length: n }, (_, i) => [i + 1, {
      uid: 'synthetic-device-' + (i + 1), name: i ? 'Device ' + (i + 1) : 'My laptop', boxPk: String(i + 1).repeat(64),
    }]));
    setZ({ safetyNumber: () => no, normalizeAddress: a => a }); setMe(seats[1].uid); setDb({});
    Object.assign(state, { g, gid: g.id, groups: [g], wallet: complete ? wallet : null,
      seats: complete ? seats : { 1: seats[1] }, seatsLoaded: true, seatsSettled: true, pending: false,
      dkg1: {}, dkg2: {}, abort: {}, done: complete ? Object.fromEntries(Object.keys(seats).map(i => [i, {
        groupKey: 'synthetic-group', publicKeyPackage: '{}',
      }])) : {}, verify: complete ? Object.fromEntries(Object.keys(seats).map(i => [i, { ok: true }])) : {},
      confirm: complete ? Object.fromEntries(Object.keys(seats).map(i => [i, { number: no }])) : {} });
    const held = complete ? Object.keys(seats) : ['1'];
    setSecrets(Object.fromEntries(held.map(i => [g.id + ':' + i, { ...seats[i], confirmed: no,
      keyPackage: 'synthetic-not-used', groupKey: 'synthetic-group', publicKeyPackage: {},
      checkedWallet: complete ? JSON.stringify(wallet) : null }])));
    setGkeys({ [g.id]: 'synthetic' });
    const record = (await import('/guided-setup-model.js')).emptyGuidedRecord();
    localStorage.setItem('zf-guided-setup:' + g.id, JSON.stringify(record));
    ui.create = false; ui.tab = 'overview'; ui.localDevicesReview = null;
    const { guidedSetupView } = await import('/app-setup.js');
    const host = guidedSetupView();
    // The reveal is tested separately; inspect the recovery document here.
    if (complete) {
      const reveal = host.querySelector('[data-key="wallet-reveal-continue"]');
      if (reveal) reveal.click();
    }
    globalThis.__messagingView = () => guidedSetupView();
    (await import('/app-loop.js')).draw();
  }, { n, complete });
  await settle();
  const reveal = page.getByRole('button', { name: 'Continue to backup options', exact: true });
  if (await reveal.count()) { await reveal.click(); await settle(); }
}
async function liveLayouts() {
  for (const complete of [false, true]) for (const n of [3, 7]) {
    await page.setViewportSize({ width: 1440, height: 900 }); await guided(n, complete);
    if (!complete) {
      if (!await page.locator('.testing').evaluate(n => n.open)) await page.locator('.testing>summary').click();
      await settle();
      check(await page.locator('.testing .device-protection').count() === 0,
        'solo setup does not repeat the completed protection choice');
    }
    for (const [width, height] of [[1440, 900], [1366, 768]]) for (const theme of ['dark', 'light']) {
      await page.setViewportSize({ width, height });
      await page.evaluate(t => { document.documentElement.dataset.theme = t; }, theme); await settle();
      const label = (complete ? 'verified arrangement' : 'expanded connection') + ' ' + n + ' ' + width;
      await fits(label, '.guided-setup', false);
      if (complete) {
        const footer = page.locator('.setup-completion-footer');
        const next = footer.getByRole('button', { name: 'Continue', exact: true });
        await next.scrollIntoViewIfNeeded();
        check(await next.isEnabled(), label + ': ready wallets can continue after recovery review');
        await fits(label + ': actions remain reachable', '.setup-completion-footer');
      }
    }
    await capture((complete ? 'backup-' : 'connect-') + n + '-desktop');
  }
}
async function businessSkip() {
  const businessContext = await browser.newContext({ reducedMotion: 'reduce' });
  try {
    const businessPage = await businessContext.newPage();
    await overviewFixture(businessContext, businessPage, { messaging: true });
    await businessPage.evaluate(async () => {
      document.documentElement.dataset.walletPlans = '1';
      (await import('/app-engine.js')).setZ({ normalizeAddress: a => a });
      (await import('/app-groups.js')).setDb({});
    });
    await startSetup(businessPage);
    await businessPage.getByRole('button', { name: 'Just Me', exact: true }).press('Enter');
    const plan = businessPage.getByRole('dialog', { name: 'Choose your wallet plan' });
    await plan.waitFor();
    check(await plan.getByRole('radio').count() === 1, 'Only Individual is available to new wallets');
    check(await plan.getByRole('link', { name: 'Contact sales' }).isVisible(),
      'Organization setup is offered through sales');
    check(await plan.getByRole('radio', { name: /Personal wallet/ }).isChecked(),
      'Only the Individual wallet can be selected');
    await businessPage.getByRole('dialog').getByRole('button', { name: 'Use this plan', exact: true }).press('Enter');
    await businessPage.getByRole('button', { name: 'Use this arrangement', exact: true }).press('Enter');
    await businessPage.getByRole('button', { name: 'Skip for now', exact: true }).click();
    const warning = businessPage.locator('[id="skip-protection-warning-create-first"]');
    await warning.waitFor();
    check((await warning.innerText()).includes('without passkey encryption'), 'Skipping protection explains local share storage before confirmation');
    await businessPage.getByRole('button', { name: 'Continue without protection', exact: true }).press('Enter');
    await businessPage.getByRole('heading', { name: 'Review your wallet', exact: true }).waitFor();
    const result = await businessPage.evaluate(async () => {
      const { ensureBusinessProfile, planState } = await import('/app-plan-state.js');
      const { browserBusinessVault, hasBrowserBusinessProfile } = await import('/business-store.js');
      // Profile storage remains available to invited members independently of onboarding.
      const put = IDBObjectStore.prototype.put;
      let refused = false;
      try {
        IDBObjectStore.prototype.put = function (value, key) {
          if (key === 'business-profile-key') throw new DOMException('Refused', 'DataCloneError');
          return put.apply(this, arguments);
        };
        await ensureBusinessProfile(true);
      } catch (error) {
        refused = error.code === 'creation_storage_unavailable' && !hasBrowserBusinessProfile();
      } finally { IDBObjectStore.prototype.put = put; }
      const created = await ensureBusinessProfile(true);
      planState.profile = null;
      const reopened = await ensureBusinessProfile(false);
      const browserVault = await browserBusinessVault();
      return {
        refused,
        sameIdentity: reopened.identity.signPk === created.identity.signPk,
        encrypted: hasBrowserBusinessProfile() && !localStorage.getItem('zf-business-vault').includes(created.identity.signSk),
        nonExportableKey: !browserVault.key.extractable,
        noPasskey: !localStorage.getItem('zf-vault'),
      };
    });
    check(Object.values(result).every(Boolean), 'Business profile creates and reopens with encrypted local storage after one skip');
  } finally { await businessContext.close(); }
}
try {
  await overviewFixture(context, page, { messaging: true });
  await plan(); await liveLayouts(); await businessSkip();
  const violations = await page.evaluate(() => [...new Set(globalThis.__setupCspViolations)]);
  check(violations.length === 0,
    'setup has no content-policy violations' + (violations.length ? ': ' + violations.join(', ') : ''));
  check(errors.length === 0, 'no browser runtime errors: ' + errors.join(', '));
  console.log('Setup layout: ' + checks.length + ' checks passed. Evidence: ' + output);
} finally {
  writeFileSync(resolve(output, 'report.json'), JSON.stringify({ checks, errors }, null, 2));
  await browser.close();
}
