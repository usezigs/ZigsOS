// Isolated Business journeys and Enterprise availability. No authenticated service,
// wallet fixture, real recipient, or outbound message is used.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { browserOutput, launchTestBrowser } from "../../solspike/harness/browser-test.mjs";
import { workspaceGroups } from "../workspace-pages.js";
const base = process.env.WORKSPACE_URL || "http://127.0.0.1:8787";
const browser = await launchTestBrowser(), output = browserOutput("business"), errors = [], requests = [], checks = [];
const check = (condition, label) => { assert.ok(condition, label); checks.push(label); };
const context = await browser.newContext({ viewport: { width: 1440, height: 1000 }, reducedMotion: "reduce", colorScheme: "dark", acceptDownloads: true });
const page = await context.newPage(); page.setDefaultTimeout(6000);
page.on("pageerror", error => errors.push(error.message));
page.on("request", request => requests.push([request.method(), new URL(request.url()).pathname]));
await context.route("**/*", route => new URL(route.request().url()).origin === base ? route.continue() : route.abort());
const nav = async id => { await page.evaluate(id => { location.hash = id; }, id); await page.locator(`.ws-nav a[href="#${id}"][aria-current]`).waitFor({ state: "attached" }); };
const next = async () => page.getByRole("button", { name: "Continue", exact: true }).click();
const primary = name => page.locator('.ws-head').getByRole('button', { name, exact: true }).click();
const shot = async name => { await page.evaluate(() => { document.querySelector('#workspace-status').hidden = true; document.activeElement?.blur(); }); await page.screenshot({ path: resolve(output, name + '.png'), fullPage: true }); };
const records = id => page.locator(`[data-workspace-records="${id}"]`);
try {
  await page.goto(base + '/workspace.html#enterprise');
  await page.getByRole('heading', { name: 'Enterprise overview', level: 1, exact: true }).waitFor();
  check(await page.locator('.ws-access-status').innerText().then(text => text.includes('Contact sales')), 'Enterprise availability is explicit');
  const issue = page.getByRole('button', { name: 'Issue a card', exact: true });
  check(await issue.getAttribute('aria-disabled') === 'true', 'Unavailable action has accessible state');
  // An aria-disabled feature still opens its availability explanation on a pointer click.
  await issue.click({ force: true });
  const access = page.getByRole('dialog', { name: 'Enterprise access', exact: true });
  check(await access.isVisible(), 'Unavailable action opens a compact access popover');
  check(await access.getByRole('link', { name: 'Contact sales', exact: true }).getAttribute('href').then(href => href.startsWith('mailto:contact@zigs.app?subject=') && !href.includes('wallet')), 'Contact sales contains only a feature inquiry');
  check(await page.getByRole('heading', { name: 'Issue a company card', exact: true }).count() === 0, 'Feature does not activate before choosing an example flow');
  await shot('enterprise-unavailable-dark');
  await page.keyboard.press('Escape');
  check(!await access.isVisible(), 'Escape dismisses availability popover');
  await page.waitForFunction(() => document.activeElement?.textContent === 'Issue a card');
  check(await issue.evaluate(element => element === document.activeElement), 'Availability popover restores keyboard focus');
  await page.setViewportSize({ width: 390, height: 844 }); await primary('Contact sales');
  check(await access.evaluate(element => { const rect = element.getBoundingClientRect(); return rect.left >= 0 && rect.right <= innerWidth; }), 'Contact sales popover fits a phone');
  await shot('enterprise-unavailable-phone');
  await access.getByRole('button', { name: 'Explore example flow', exact: true }).click();
  await page.getByRole('button', { name: 'Issue a card', exact: true }).click();
  check(await page.getByRole('heading', { name: 'Issue a company card', exact: true }).isVisible(), 'Explicit exploration keeps local example flows available');
  const businessPages = workspaceGroups.find(([, , section]) => section === 'business')[1];
  for (const theme of ['dark', 'light']) for (const width of [1440, 1024, 390, 320]) {
    await page.setViewportSize({ width, height: width > 760 ? 1000 : 844 });
    await page.evaluate(theme => { document.documentElement.dataset.theme = theme; }, theme);
    for (const descriptor of businessPages) {
      await nav(descriptor.id);
      check(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), `${descriptor.id} fits ${width}px ${theme}`);
      check(await page.locator('.biz-intro .icon-object svg').count() === 1, `${descriptor.id} uses original dimensional art`);
      if ([1440, 390].includes(width)) await shot(`${descriptor.id}-${theme}-${width}`);
    }
  }
  await page.setViewportSize({ width: 1440, height: 1000 }); await page.evaluate(() => { document.documentElement.dataset.theme = 'dark'; });
  await nav('team'); await primary('Invite member');
  await page.getByLabel('Member label', { exact: true }).fill('Example business reviewer');
  await page.getByLabel('Role', { exact: true }).selectOption('Bookkeeper'); await next();
  await page.getByRole('checkbox', { name: /Operations/ }).uncheck(); await next();
  check(await page.getByText('Assign at least one wallet before continuing.', { exact: true }).isVisible(), 'Team invitation needs an assigned wallet');
  await page.getByRole('checkbox', { name: /Reserve/ }).check(); await next(); await shot('team-invitation-review');
  await page.getByRole('button', { name: 'Create invitation', exact: true }).click(); await page.getByRole('button', { name: 'Done', exact: true }).click();
  const memberRow = records('team').getByRole('row').filter({ hasText: 'Example business reviewer' });
  check(await memberRow.innerText().then(text => text.includes('Bookkeeper') && text.includes('Reserve') && !text.includes('Operations')), 'Role and wallet scope are retained');
  await memberRow.getByRole('button').click();
  check(await page.locator('#workspace-detail').innerText().then(text => text.includes('exports · read') && !text.includes('payouts · prepare')), 'Member duties match the role capability model');
  await nav('treasury'); await primary('Add wallet');
  await page.getByLabel('Wallet name', { exact: true }).fill('Grants'); await page.getByLabel('Purpose', { exact: true }).fill('Community funding');
  await page.getByLabel('Approval rule', { exact: true }).selectOption('3 of 5'); await next();
  await page.getByRole('button', { name: 'Add wallet plan', exact: true }).click();
  check(await records('treasury').getByRole('row').filter({ hasText: 'Grants' }).innerText().then(text => text.includes('3 of 5') && text.includes('Draft')), 'New wallet remains a plan awaiting device enrollment');
  await page.getByRole('button', { name: 'Allocate funds', exact: true }).click();
  await page.getByLabel('Amount', { exact: true }).fill('1.25'); await next();
  await page.getByRole('button', { name: 'Request allocation approvals', exact: true }).click();
  check(await page.getByRole('cell', { name: '1.25 ZEC', exact: true }).count() === 1, 'Treasury allocation enters its review queue');
  await nav('business-recipients'); await primary('Propose recipient');
  await page.getByLabel('Company label', { exact: true }).fill('Example recipient'); await page.getByLabel('Purpose', { exact: true }).fill('Research payment');
  const destination = 'EXAMPLE-NONFUNDABLE-' + 'z'.repeat(200);
  await page.getByLabel('Full example destination', { exact: true }).fill(destination); await next();
  await page.getByRole('button', { name: 'Submit destination for review', exact: true }).click();
  await records('business-recipients').getByRole('button', { name: 'Review Example recipient', exact: true }).click();
  check(await page.locator('#workspace-detail').innerText().then(text => text.includes(destination)), 'Full destination survives review without truncation');
  await page.getByRole('checkbox', { name: 'I checked the full destination through a separate channel', exact: true }).check();
  await page.getByRole('button', { name: 'Approve destination', exact: true }).click();
  check(await records('business-recipients').getByRole('row').filter({ hasText: 'Example recipient' }).innerText().then(text => text.includes('Verified')), 'Recipient becomes reviewed only after acknowledgment');
  await nav('payouts'); await primary('New payout run');
  await page.getByLabel('Run name', { exact: true }).fill('December contractors');
  await page.getByLabel('Source wallet', { exact: true }).selectOption('Reserve'); await next();
  await page.getByRole('button', { name: 'Add recipient', exact: true }).click();
  const second = page.getByRole('group', { name: 'Recipient 2', exact: true });
  await second.getByLabel('Recipient label', { exact: true }).fill('Research partner');
  await second.getByLabel('Full example destination', { exact: true }).fill('EXAMPLE-ZEC-01');
  await second.getByLabel('Amount', { exact: true }).fill('3.25'); await next();
  check(await page.getByText('Each recipient needs a distinct destination.', { exact: true }).isVisible(), 'Payout review blocks duplicate destinations');
  await second.getByLabel('Full example destination', { exact: true }).fill('EXAMPLE-ZEC-02'); await next(); await shot('payout-run-review');
  check(await page.getByText('5.75 ZEC', { exact: true }).isVisible(), 'Batch review sums exact asset units');
  await page.getByRole('button', { name: 'Request payout approvals', exact: true }).click();
  check(await records('payouts').getByRole('row').filter({ hasText: 'December contractors' }).innerText().then(text => text.includes('Needs review')), 'Payout run enters wallet approval flow');
  await nav('approvals');
  await page.getByRole('button', { name: 'Review Payout run · December contractors', exact: true }).click();
  const payoutTerms = await page.locator('#workspace-detail').innerText();
  for (const value of ['Reserve', '3 of 5 devices', '0 of 3', 'EXAMPLE-ZEC-01', 'EXAMPLE-ZEC-02', '2.50 ZEC', '3.25 ZEC'])
    check(payoutTerms.includes(value), 'Payout approval retains ' + value);
  await page.getByRole('button', { name: 'Record approval', exact: true }).click();
  check(await records('approvals').getByRole('row').filter({ hasText: 'Payout run · December contractors' }).innerText().then(text => text.includes('3 of 3')), 'Example Reserve completion preserves its required approval count');
  await nav('payouts');
  await primary('New payout run'); await page.getByLabel('Run name', { exact: true }).fill('CSV sample'); await next();
  await page.getByText('Import a recipient list', { exact: true }).click();
  await page.getByLabel("Payout CSV").fill("label,asset,route,address,amount,recipientId\nTest,SOL,sol-private,EXAMPLE,1,");
  await page.getByRole("button", { name: "Load CSV rows" }).click();
  check(await page.getByText("Row 2 must use ZEC.").isVisible(), "Wrong asset identifies its CSV row");
  await page.getByLabel('Payout CSV', { exact: true }).fill('label,asset,route,address,amount,recipientId\n"Example, CSV",ZEC,zec-shielded,EXAMPLE-CSV-01,0.10000001,\nSecond,ZEC,zec-shielded,EXAMPLE-CSV-02,0.2,');
  await page.getByRole('button', { name: 'Load CSV rows', exact: true }).click(); await next();
  check(await page.getByText('0.30000001 ZEC', { exact: true }).isVisible(), 'CSV import preserves quoted labels and exact precision');
  await nav('payroll'); await primary('Prepare pay run');
  await page.getByLabel('Pay period', { exact: true }).fill('December 2026'); await page.getByLabel('Pay date', { exact: true }).fill('2026-12-31'); await next();
  await page.getByRole('checkbox', { name: /Team member 08/ }).uncheck();
  check(await page.getByText("$7,850.00 USDC equivalent · 7 included · 1 excluded").isVisible(),
    "Changing the roster updates the planned total before review");
  await next();
  check(await page.getByText('$7,850.00 USDC equivalent', { exact: true }).isVisible(), 'Payroll snapshot reflects the chosen roster');
  await page.getByRole('button', { name: 'Request payroll review', exact: true }).click();
  check(await page.locator(".biz-payroll-plan").evaluate(node =>
    /December 2026.*7 recipients.*2026-12-31.*7,850.00 USDC/s.test(node.innerText))
    && await page.locator(".ent-table tbody tr").count() === 7,
  "The payroll plan and register show the same snapshot");
  check(await records('payroll').getByRole('row').filter({ hasText: 'December 2026' }).innerText().then(text => text.includes('7 recipients')), 'Payroll records the selected compensation snapshot');
  await nav('expenses'); await primary('Submit expense');
  await page.getByLabel('Expense title', { exact: true }).fill('Example research tooling'); await page.getByLabel('Amount', { exact: true }).fill('99'); await next();
  await page.getByLabel('Enterprise purpose', { exact: true }).fill('Research workspace');
  await page.getByLabel('Receipt reference', { exact: true }).fill('INV-EXAMPLE-99');
  await page.getByLabel("Receipt date").fill("2026-11-18");
  await next();
  await page.getByRole('button', { name: 'Submit expense for review', exact: true }).click();
  check(await page.locator('.biz-receipt').innerText().then(text =>
    text.includes('INV-EXAMPLE-99') && text.includes('2026-11-18') && !text.includes('EXP-0149')),
  'Expense desk retains submitted evidence');
  await page.getByRole('button', { name: 'Review expense', exact: true }).click(); await page.getByRole('button', { name: 'Approve expense', exact: true }).click();
  await page.getByRole('button', { name: 'Review expense', exact: true }).click(); await page.getByRole('button', { name: 'Queue reimbursement review', exact: true }).click();
  check(await records('expenses').getByRole('row').filter({ hasText: 'Example research tooling' }).innerText().then(text => text.includes('Payment review')), 'Expense approval keeps reimbursement in a separate review');
  await nav('accounting');
  await records('accounting').getByRole('button', { name: 'Review TX-0141 · Infrastructure', exact: true }).click();
  await page.getByLabel('Accounting category', { exact: true }).selectOption('Hosting'); await page.getByLabel('Reconciliation note', { exact: true }).fill('Invoice checked');
  await page.getByRole('button', { name: 'Save reconciliation', exact: true }).click();
  check(await page.getByText('Every record is reconciled', { exact: true }).isVisible(), 'Month-end status reflects resolved exceptions');
  await page.getByRole('button', { name: 'Prepare ledger export', exact: true }).click(); await next();
  const downloadPromise = page.waitForEvent('download'); await page.getByRole('button', { name: 'Export reviewed CSV', exact: true }).click();
  const download = await downloadPromise, csv = await readFile(await download.path(), 'utf8');
  check(csv.includes('Infrastructure') && !csv.includes('Needs review'), 'Reviewed export includes reconciliation results');
  await nav("business");
  const desk = await page.locator(".biz-review-desk").innerText();
  check(/December contractors.*Approved/s.test(desk) && /December 2026 payroll.*7850.00 USDC/s.test(desk),
    "Business reflects the approved payout and current planned payroll");
  check(await page.getByText("0 outstanding", { exact: true }).isVisible(),
    "The reconciled transaction leaves the outstanding count");
  await nav('support'); await primary('New request');
  await page.getByLabel('Subject', { exact: true }).fill('Example reconciliation question'); await page.getByLabel('Topic', { exact: true }).selectOption('Accounting');
  await page.getByLabel('Description', { exact: true }).fill('Please review this example export scope.'); await next();
  await page.getByLabel("Context to include").selectOption("Description only"); await next();
  check(await page.getByText("Excluded", { exact: true }).isVisible(), "Description-only review excludes wallet context");
  await page.getByRole('button', { name: 'Create support request', exact: true }).click();
  check(await page.locator('.biz-case-thread').innerText().then(text => text.includes('Please review this example export scope.')), 'Support case preserves its submitted context');
  await page.getByLabel('Support reply', { exact: true }).fill('Example follow-up with a record reference.'); await page.getByRole('button', { name: 'Add reply', exact: true }).click();
  check(await page.locator('.biz-case-thread').innerText().then(text => text.includes('Example follow-up with a record reference.')), 'Support conversation accepts a local reply');
  await records("support").getByRole("button", { name: /Review .*Example reconciliation question/ }).click();
  check(await page.locator("#workspace-detail").getByText("Description only").isVisible(),
    "Reopening the case preserves the selected disclosure");
  check(errors.length === 0, 'No browser exceptions: ' + errors.join(', '));
  check(requests.every(([method, path]) => method === 'GET' && !/\/sol\/|\/rpc|\/plans\/|\/account/.test(path)), 'Business and sales previews make no wallet, provider, or message requests');
  console.log(`business: ${checks.length} checks passed across ${businessPages.length} pages and availability flows`);
} finally { await browser.close(); }
