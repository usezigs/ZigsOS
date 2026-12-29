// Real message renderers, signed synthetic conversations and no external requests or sends.
import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { browserOutput, launchTestBrowser, openBrowserWallet } from '../../solspike/harness/browser-test.mjs';
import { overviewFixture, settleOverview, OVERVIEW_ORIGIN } from '../../solspike/harness/overview-redesign-fixture.mjs';
import { installMessagingFixture } from '../../solspike/harness/messaging-redesign.mjs';
process.chdir(fileURLToPath(new URL('../../', import.meta.url)));
const output = browserOutput('messages-layout'), checks = [], errors = [];
const browser = await launchTestBrowser();
const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, reducedMotion: 'reduce', colorScheme: 'dark' });
const page = await context.newPage(); page.setDefaultTimeout(10000);
page.on('pageerror', error => errors.push(error.message));
const check = (pass, label) => { assert.ok(pass, label); checks.push(label); };
const settle = async () => { await settleOverview(page); await page.waitForTimeout(80); };
const capture = name => page.screenshot({ path: resolve(output, name + '.png'), fullPage: true, animations: 'disabled' });
function clipped() {
  const shown = n => !n.matches('[aria-hidden=true],.openglass-backdrop-slot') && n.checkVisibility()
    && !n.closest('[hidden],details:not([open])>:not(summary)');
  return [...document.querySelectorAll('.messages-empty>*,.messages-composer,.messages-conversation-body>.composer,.messages-account-setup')].filter(shown).flatMap(node => {
    const box = node.getBoundingClientRect();
    for (let parent = node.parentElement; parent && parent.id !== 'app'; parent = parent.parentElement) {
      const overflow = getComputedStyle(parent).overflowY;
      if (['auto', 'scroll'].includes(overflow)) break;
      if (!['hidden', 'clip'].includes(overflow)) continue;
      const r = parent.getBoundingClientRect();
      if (box.top < r.top - 2 || box.bottom > r.bottom + 2) return [{ node: node.className, parent: parent.className, top: box.top, bottom: box.bottom, parentTop: r.top, parentBottom: r.bottom }];
    }
    return [];
  });
}
async function requestChecks() {
  await page.setViewportSize({ width: 320, height: 568 });
  await page.evaluate(() => {
    const { keys, state, gid, address, paint } = globalThis.__messagingFixture;
    state.wallet.address = address;
    keys.sec(gid, 1).checkedWallet = JSON.stringify(state.wallet);
    paint();
  });
  const actions = page.locator('.messages-actions > summary');
  const draft = page.locator('.messages-composer textarea').first();
  await draft.fill('Keep this message');
  await actions.click();
  await page.getByRole('button', { name: 'Request a payment', exact: true }).click();
  await settle();
  const form = page.locator('.req-form');
  const mode = form.locator('select[name=amountMode]');
  const amount = form.locator('input[name=amt]');
  const submit = form.getByRole('button', { name: 'Send request' });
  check(await form.evaluate(n => n.scrollWidth <= n.clientWidth + 1), 'request fits at 320px');
  check(await form.locator('.req-destination').innerText().then(s => s.startsWith('Testnet · utest1')),
    'checked receiving network and address shown');
  check(await submit.isEnabled(), 'checked address enables the request');
  await amount.fill('0.125');
  await mode.selectOption('open');
  check(await amount.isDisabled() && await amount.inputValue() === '', 'open request clears amount');
  await mode.selectOption('fixed');
  check(await amount.evaluate(n => n.validity.valueMissing), 'fixed request needs a new amount');
  await amount.fill('0.25');
  await amount.focus();
  await page.evaluate(() => {
    const { keys, state, gid, paint } = globalThis.__messagingFixture;
    state.wallet.address = 'utest1' + 'replacement'.repeat(10);
    keys.sec(gid, 1).checkedWallet = JSON.stringify(state.wallet);
    paint();
  });
  // Live updates keep the active keyboard. The whole form redraws on focusout.
  await amount.blur();
  await settle();
  check(await amount.inputValue() === '0.25', 'a wallet update keeps the typed amount');
  const target = form.locator('select[name=to]');
  check(await target.inputValue() === '' && await submit.isDisabled(), 'changed address blocks submission');
  check(await form.locator('.req-destination').innerText() === '', 'old address cleared');
  await target.selectOption({ index: 0 });
  check(await submit.isEnabled() && (await form.locator('.req-destination').innerText()).includes('replacement'),
    'explicit reselection reveals the new address and restores submission');
  await page.evaluate(() => { document.documentElement.style.fontSize = '200%'; });
  for (const [width, height] of [[320, 400], [390, 844], [1440, 900]]) {
    await page.setViewportSize({ width, height });
    await settle();
    await amount.focus();
    await submit.focus();
    await settle();
    check(await form.evaluate(n => n.scrollWidth <= n.clientWidth + 1), width + ' enlarged request fits');
    const hit = await submit.evaluate(n => {
      const r = n.getBoundingClientRect();
      const at = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2);
      return n.contains(at) ? null : [r.top, r.bottom, at?.className];
    });
    check(!hit, width + ' enlarged request submit is reachable ' + JSON.stringify(hit));
  }
  await page.evaluate(() => { document.documentElement.style.removeProperty('font-size'); });
  await page.setViewportSize({ width: 320, height: 568 });
  const memo = form.locator('input[name=memo]');
  await memo.fill('Keep this request');
  await memo.blur();
  await page.evaluate(() => {
    const { keys, gid, paint } = globalThis.__messagingFixture;
    keys.sec(gid, 1).checkedWallet = null;
    paint();
  });
  await form.getByRole('button', { name: 'Review address checks' }).click();
  await form.waitFor({ state: 'detached' });
  await page.evaluate(() => {
    const { keys, gid, state, ui, paint } = globalThis.__messagingFixture;
    if (ui.tab !== 'recovery') throw new Error('Expected address checks');
    keys.sec(gid, 1).checkedWallet = JSON.stringify(state.wallet);
    ui.tab = 'messages';
    paint();
  });
  await settle();
  check(await form.isVisible(), 'returning from address checks reopens the pending request');
  check(await amount.inputValue() === '0.25' && await memo.inputValue() === 'Keep this request',
    'request terms survive address checks');
  check(await submit.isDisabled(), 'rechecking the wallet still requires selecting the destination');
  await form.getByRole('button', { name: 'Cancel' }).click();
  await settle();
  check(await draft.inputValue() === 'Keep this message', 'request cancellation preserves message');
  check(await actions.evaluate(n => n === document.activeElement), 'return to conversation actions');
  await actions.click();
  await page.getByRole('button', { name: 'Request a payment', exact: true }).click();
  check(await memo.inputValue() === '' && await amount.inputValue() === '', 'cancel clears the draft');
  await form.getByRole('button', { name: 'Cancel' }).click();
  await draft.fill('');
}
async function checkGuide() {
  const opener = page.getByRole('button', { name: 'How it works', exact: true }).first();
  await opener.press('Enter');
  const guide = page.locator('.messages-tutorial');
  await guide.waitFor();
  const eyebrow = guide.locator('.messages-tutorial-eyebrow');
  const size = () => eyebrow.evaluate(node => parseFloat(getComputedStyle(node).fontSize));
  const initial = await size();
  check(await guide.locator('.messages-tutorial-actions .btn.primary').evaluate(button =>
    button.clientHeight >= 42 && button.clientHeight <= 64), 'Next fits a single control row');
  await page.evaluate(() => { document.documentElement.style.fontSize = '200%'; });
  await settle();
  await capture('tutorial-320-large');
  check(await size() >= initial * 1.9, 'Guide labels follow the text preference');
  for (let step = 1; step <= 4; step++) {
    await guide.getByText(new RegExp(step + ' of 4')).waitFor();
    await settle();
    check(await guide.evaluate(node => {
      const title = node.querySelector('h2');
      const box = title.getBoundingClientRect();
      const skip = node.querySelector('.messages-tutorial-head .btn');
      return document.activeElement === title && box.top >= node.getBoundingClientRect().top - 1
        && box.bottom <= innerHeight + 1 && node.scrollWidth <= node.clientWidth + 1
        && skip.clientHeight <= parseFloat(getComputedStyle(skip).fontSize) * 2.5
        && [...node.querySelectorAll('button,.messages-tutorial-copy,.messages-education-art')]
          .every(item => item.scrollWidth <= item.clientWidth + 1);
    }), 'Guide step ' + step + ' exposes its heading and fits enlarged text');
    await guide.getByRole('button', { name: step === 4 ? 'Done' : 'Next', exact: true }).press('Enter');
  }
  await guide.waitFor({ state: 'hidden' });
  await settle();
  check(await opener.evaluate(node => node === document.activeElement), 'Guide returns to Messages');
  await page.evaluate(() => { document.documentElement.style.removeProperty('font-size'); });
}
async function enlargedThread(scene) {
  await page.evaluate(() => { document.documentElement.style.fontSize = '200%'; });
  await settle();
  await capture(scene + '-large');
  const issues = await page.locator('.messages-thread').first().evaluate(thread => {
    const selector = ['.messages-thread-header', '.messages-thread-title', '.messages-link-warning',
      '.messages-chat-invite', '.msg-head', '.msg-text', '.composer-row', '.badge', '.btn'];
    return [...thread.querySelectorAll(selector.join())].filter(node =>
      node.clientWidth && node.scrollWidth > node.clientWidth + 1).map(node => node.className);
  });
  check(!issues.length, scene + ' fits at double text size: ' + issues.join(', '));
  if (scene === 'contact') {
    const details = page.locator('.messages-transaction').first();
    await details.locator('summary').press('Enter');
    const id = await details.locator('.hex').innerText();
    check(id === '12'.repeat(32) && await details.evaluate(n =>
      n.scrollWidth <= n.clientWidth + 1 && n.innerText.includes('testnet.zecblock.com')
      && n.innerText.includes('IP address') && n.querySelector('a').target === '_blank'),
    'Transaction terms and exact ID fit beside the external action');
    await page.evaluate(() => {
      globalThis.zigsPrivateSession = { online: () => true };
      globalThis.__messagingFixture.paint();
    });
    await settle();
    check(await details.evaluate(n => !n.querySelector('a') && n.open
      && n.innerText.includes('private session blocks') && n.innerText.includes('testnet.zecblock.com')
      && n.querySelector('button').innerText.includes('Copy transaction ID')),
    'Private mode retains the local ID and names the blocked destination');
    await page.evaluate(() => {
      delete globalThis.zigsPrivateSession;
      globalThis.__messagingFixture.paint();
    });
    await settle();
    const draft = page.locator('#chat-text-oc-1');
    await draft.fill('Please review this example.');
    await page.getByRole('button', { name: 'Send on chain', exact: true }).click();
    const review = page.getByRole('dialog', { name: 'Review message cost' });
    await review.waitFor();
    check(await review.evaluate(node => node.scrollWidth <= node.clientWidth + 1
      && [...node.querySelectorAll('dd')].every(value =>
        value.getBoundingClientRect().top >= value.previousElementSibling.getBoundingClientRect().bottom)
      && node.innerText.includes('Personal messaging account') && node.innerText.includes('Total debit')),
    'The full funding source and debit stack at double text size');
    await review.getByRole('button', { name: 'Keep editing' }).click();
    check(await draft.inputValue() === 'Please review this example.', 'Cost review preserves the draft');
  }
  await page.evaluate(() => { document.documentElement.style.removeProperty('font-size'); });
}
async function matrix(scene) {
  await page.goto(OVERVIEW_ORIGIN);
  await openBrowserWallet(page);
  await page.locator('#app').waitFor({ state: 'attached' });
  await installMessagingFixture(page, scene, 'after');
  if (scene === 'setup') await page.getByRole('tab', { name: 'Network messages', exact: true }).click();
  for (const [width, height] of [[1440, 900], [1366, 768], [1024, 600], [390, 844], [320, 568]]) {
    await page.setViewportSize({ width, height });
    for (const theme of ['dark', 'light']) {
      await page.evaluate(t => { document.documentElement.dataset.theme = t; }, theme); await settle();
      check(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), `${scene} ${width} ${theme}: no horizontal overflow`);
      const hidden = await page.evaluate(clipped);
      if (hidden.length) { await capture('clipping-' + scene + '-' + width); console.log(hidden); }
      check(hidden.length === 0, `${scene} ${width} ${theme}: content and composer are never clipped`);
      if (scene === 'team' && width <= 390) {
        const send = page.locator('.composer .btn.primary');
        const clear = () => send.evaluate(node => {
          const rect = node.getBoundingClientRect();
          const dock = document.querySelector('.tab-bar').getBoundingClientRect();
          return rect.bottom <= dock.top + 1 && rect.top >= 0 && rect.bottom <= innerHeight + 1;
        });
        await page.evaluate(() => scrollTo(0, 0));
        await settle();
        check(await clear(), width + ' ' + theme + ': Send starts clear of navigation');
        await page.locator('.composer textarea').focus();
        await settle();
        check(await clear(), width + ' ' + theme + ': typing keeps Send clear of navigation');
        await page.locator('.composer textarea').blur();
      }
      if (scene === 'inbox' && width >= 761) {
        const thread = page.locator('.messages-empty');
        await thread.evaluate(n => { n.scrollTop = n.scrollHeight; });
        const reachable = await thread.evaluate(n => {
          const note = n.querySelector('p:last-of-type').getBoundingClientRect(), box = n.getBoundingClientRect();
          return note.bottom <= box.bottom + 1;
        });
        check(reachable, `${width} ${theme}: all empty-state information can be reached`);
      }
    }
    if ([1440, 320].includes(width)) await capture(scene + '-' + width);
  }
  if (scene === 'setup') {
    await page.evaluate(() => {
      const sizes = [...document.querySelectorAll('.messages-workspace *')].map(node => {
        const style = getComputedStyle(node);
        return [node, parseFloat(style.fontSize), parseFloat(style.lineHeight)];
      });
      for (const [node, size, line] of sizes) {
        node.style.fontSize = size * 2 + 'px';
        if (line) node.style.lineHeight = line * 2 + 'px';
      }
    });
    for (const width of [320, 375, 390, 400, 480]) {
      await page.setViewportSize({ width, height: 568 });
      await settle();
      const fits = await page.evaluate(() => {
        const tabs = [...document.querySelectorAll('.messages-workspace .messages-tabs button')];
        return tabs.length > 1 && document.documentElement.scrollWidth <= innerWidth + 1
          && tabs.every(button => button.getBoundingClientRect().right <= innerWidth + 1
            && button.scrollWidth <= button.clientWidth + 1);
      });
      check(fits, width + 'px Network messages fits at double text size');
    }
  }
  if (scene === 'inbox') await checkGuide();
  if (['direct', 'invite', 'contact', 'team'].includes(scene)) await enlargedThread(scene);
  if (scene === 'team') await requestChecks();
  if (['team', 'direct', 'contact'].includes(scene)) {
    await page.setViewportSize({ width: 1366, height: 600 }); await settle();
    const log = page.locator('.messages-workspace .chat-log').first();
    if (await log.count()) {
      await log.evaluate(n => { const row = n.querySelector('.msg'); if (row) for (let i = 0; i < 30; i++) n.append(row.cloneNode(true)); });
      const result = await log.evaluate(n => { n.scrollTop = n.scrollHeight; return n.scrollTop > 0 || n.scrollHeight <= n.clientHeight; });
      check(result, scene + ': long histories can scroll to their newest message');
    }
    check((await page.evaluate(clipped)).length === 0, scene + ': long histories keep the composer reachable');
  }
}
try {
  await overviewFixture(context, page, { messaging: true });
  for (const scene of ['inbox', 'team', 'direct', 'contact', 'changed-key', 'invite', 'setup']) await matrix(scene);
  check(errors.length === 0, 'no browser runtime errors: ' + errors.join(', '));
  console.log('Messages layout: ' + checks.length + ' checks passed. Evidence: ' + output);
} finally {
  writeFileSync(resolve(output, 'report.json'), JSON.stringify({ checks, errors }, null, 2));
  await browser.close();
}
