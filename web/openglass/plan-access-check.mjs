// Individual/Business preview and the real wallet's upgrade renderer. All wallets,
// profiles and service data are synthetic; no billing or payment request is made.
import assert from "node:assert/strict";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { browserOutput, launchTestBrowser } from "../../solspike/harness/browser-test.mjs";
import { overviewFixture } from "../../solspike/harness/overview-redesign-fixture.mjs";
import { BUSINESS_TOOLS } from "../wallet-plan-model.js";
import { workspaceGroups } from "../workspace-pages.js";
process.chdir(fileURLToPath(new URL("../../", import.meta.url)));
const base = process.env.WORKSPACE_URL || "http://127.0.0.1:8787", output = browserOutput("plan-access");
const browser = await launchTestBrowser(), checks = [], errors = [], requests = [];
const check = (condition, label) => { assert.ok(condition, label); checks.push(label); };
const context = await browser.newContext({ viewport: { width: 1440, height: 1000 }, reducedMotion: "reduce", colorScheme: "dark" });
const page = await context.newPage(); page.setDefaultTimeout(6000);
page.on("pageerror", error => errors.push(error.message));
page.on("request", request => requests.push([request.method(), new URL(request.url()).pathname]));
await context.route("**/*", route => new URL(route.request().url()).origin === base ? route.continue() : route.abort());
const nav = async id => { await page.evaluate(id => { location.hash = id; }, id); await page.locator(`.ws-nav a[href="#${id}"][aria-current]`).waitFor({ state: "attached" }); };
const upgrade = () => page.getByRole("dialog", { name: /Explore Enterprise|Review Enterprise preview/ });
const activate = async () => {
  await upgrade().getByRole('button', { name: 'Preview Enterprise tools', exact: true }).click();
  check(await upgrade().getByText('Local preview · no payment collected', { exact: true }).isVisible(), 'Review clearly identifies non-payment preview');
  await upgrade().getByRole('button', { name: 'Open Enterprise preview', exact: true }).click();
};
try {
  const response = await context.request.get(base + "/");
  check(response.status() === 200, "Full local app is serving");
  check((await response.text()).includes('data-wallet-plans="1"'), "Local app exposes plan navigation");
  await page.goto(base + "/workspace.html?plan=individual#team");
  await page.getByRole('heading', { name: 'Team', exact: true, level: 1 }).waitFor();
  check(await page.getByLabel('Example plan', { exact: true }).inputValue() === 'individual', 'Individual preview starts on requested plan');
  for (const descriptor of workspaceGroups.find(([, , section]) => section === 'business')[1]) {
    await nav(descriptor.id);
    check(await page.getByRole('button', { name: 'Explore Enterprise', exact: true }).isVisible(), descriptor.id + ': Enterprise preview is discoverable');
    if (descriptor.action) check(await page.locator('.ws-head').getByRole('button', { name: descriptor.action, exact: true }).getAttribute('aria-disabled') === 'true', descriptor.id + ': action is locked on Individual');
  }
  await nav('team');
  await page.locator('.ws-head').getByRole('button', { name: 'Invite member', exact: true }).click({ force: true });
  check(await upgrade().isVisible(), 'Locked Business action opens the Enterprise preview');
  const contact = upgrade().getByRole("link", { name: "Contact sales" });
  check(/^mailto:/.test(await contact.getAttribute("href")), "Business setup is through sales");
  check(await page.getByRole('heading', { name: 'Invite a team member', exact: true }).count() === 0, 'No premium action executes before upgrade');
  for (const theme of ['dark', 'light']) for (const width of [1440, 390, 320]) {
    await page.setViewportSize({ width, height: width > 760 ? 1000 : 844 });
    await page.evaluate(theme => { document.documentElement.dataset.theme = theme; }, theme);
    check(await upgrade().evaluate(element => { const r = element.getBoundingClientRect(); return r.left >= 0 && r.right <= innerWidth && r.top >= 0 && r.bottom <= innerHeight + 1; }), `Upgrade fits ${width}px ${theme}`);
    await page.screenshot({ path: resolve(output, `individual-upgrade-${theme}-${width}.png`), fullPage: true });
  }
  await page.keyboard.press('Escape');
  check(await page.getByLabel('Example plan', { exact: true }).inputValue() === 'individual', 'Closing review does not change plan');
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.getByRole('button', { name: 'Explore Enterprise', exact: true }).click();
  await activate();
  check(await page.getByLabel('Example plan', { exact: true }).inputValue() === 'business', 'Explicit activation enables Business example');
  check(await page.locator('button[data-upgrade-required]').count() === 0, 'Business actions unlock after example activation');
  await page.locator('.ws-head').getByRole('button', { name: 'Invite member', exact: true }).click();
  check(await page.getByRole('heading', { name: 'Invite a team member', exact: true }).isVisible(), 'Unlocked workflow opens normally');
  await page.getByRole('button', { name: 'Cancel', exact: true }).click();
  await page.getByLabel('Example plan', { exact: true }).selectOption('individual');
  check(await page.locator('.ws-head').getByRole('button', { name: 'Invite member', exact: true }).getAttribute('aria-disabled') === 'true', 'Switching back to Individual restores locks');
  await nav('enterprise');
  await page.getByLabel('Example plan', { exact: true }).selectOption('business');
  await activate();
  check(await page.getByRole('button', { name: 'Contact sales', exact: true }).isVisible(), 'Business subscription does not unlock Enterprise');
  check(await page.getByRole('button', { name: 'Issue a card', exact: true }).getAttribute('aria-disabled') === 'true', 'Enterprise card issuing remains unavailable');
  await page.getByLabel('Example plan', { exact: true }).selectOption('individual'); await nav('overview');
  await page.setViewportSize({ width: 1280, height: 720 });
  check(await page.locator('button[data-upgrade-required]').count() === 0, 'Ordinary wallet actions remain available on Individual');
  check(await page.evaluate(() => document.documentElement.scrollHeight <= innerHeight + 1), 'Individual Overview still fits 1280 × 720');
  check(requests.every(([method, path]) => method === 'GET' && !/\/api\/|\/rpc|\/sol\//.test(path)), 'Plan walkthrough creates no billing or wallet requests');

  const realContext = await browser.newContext({ viewport: { width: 1440, height: 1000 }, reducedMotion: 'reduce' });
  const realPage = await realContext.newPage(), apiRequests = [];
  realPage.on('pageerror', error => errors.push(error.message));
  realPage.on('request', request => { if (new URL(request.url()).pathname.startsWith('/api/')) apiRequests.push(JSON.parse(request.postData() || '{}').type); });
  await overviewFixture(realContext, realPage);
  await realPage.evaluate(async () => { document.documentElement.dataset.walletPlans = '1'; (await import('/app-loop.js')).draw(); });
  for (const [key, label] of BUSINESS_TOOLS) {
    check(await realPage.locator('#tab-' + key + ', #tab-feature-' + key).count() === 0,
      'Individual wallet cannot enter organization tools via ' + label);
  }
  await realPage.locator('#side-enterprise').click();
  const actualUpgrade = realPage.getByRole('dialog');
  await actualUpgrade.waitFor();
  check(await actualUpgrade.getByRole('link', { name: 'Contact sales' }).isVisible(),
    'New organizations are directed to sales');
  check(await actualUpgrade.locator('.plan-rate').count() === 0,
    'The wallet does not offer a self-service organization invoice');
  check(apiRequests.every(type => type === 'pro.status'),
    'No business commands from the Individual wallet');
  check(errors.length === 0, 'No browser exceptions: ' + errors.join(', '));
  console.log(`plan access: ${checks.length} checks passed; real subscription payment remains disabled`);
} finally { await browser.close(); }
