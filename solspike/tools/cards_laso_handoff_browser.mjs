import assert from 'node:assert/strict';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { browserName, browserOutput, launchTestBrowser } from '../harness/browser-test.mjs';
import { overviewFixture } from '../harness/overview-redesign-fixture.mjs';

process.chdir(fileURLToPath(new URL('../../', import.meta.url)));
const staging = 'https://staging.zigs.app';
const laso = 'https://laso.finance/';
const output = browserOutput(`cards-laso-handoff-${browserName}`, process.env.ZIGS_CARDS_OUTPUT);
const browser = await launchTestBrowser();

async function check({ origin, width, height, enabled }) {
  const touch = width < 600;
  const context = await browser.newContext({ viewport: { width, height }, hasTouch: touch, reducedMotion: 'reduce' });
  try {
    const page = await context.newPage();
    page.setDefaultTimeout(8000);
    const external = [], cardsRequests = [], errors = [];
    page.on('pageerror', error => errors.push(error.name));
    await overviewFixture(context, page, { origin });
    await context.addCookies([{ name: 'example_zigs_session', value: 'synthetic-session', url: origin }]);
    await context.route(origin + '/api/cards/**', route => {
      cardsRequests.push(route.request().method());
      return route.abort();
    });
    await context.route(laso + '**', async route => {
      const request = route.request();
      const { referer, cookie, authorization } = await request.allHeaders();
      external.push({ url: request.url(), method: request.method(), body: request.postData(), referer, cookie, authorization });
      return route.fulfill({ contentType: 'text/html', body: '<h1>Simulated issuer destination</h1>' });
    });

    const menu = page.locator('#wallet-menu');
    if (await menu.isVisible()) await menu.click();
    await page.locator('[data-sidebar-nav="feature-personal-cards"]').click();
    const heading = name => page.getByRole('heading', { name, exact: true });
    const link = page.getByRole('link', { name: 'Continue to Laso', exact: true });
    const capture = async state => {
      await page.evaluate(() => document.fonts.ready);
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
      await page.screenshot({ path: resolve(output, `${state}-${width}.png`), fullPage: true });
    };
    await heading('Cards are not available yet').waitFor();
    assert.equal(await link.count(), 0);
    if (enabled) await capture('off');
    await page.evaluate(async () => {
      document.documentElement.dataset.cardsLasoHandoff = 'us-pilot';
      (await import('/app-loop.js')).draw();
    });
    if (enabled) {
      await heading('U.S. prepaid card pilot').waitFor();
      assert.equal(await link.getAttribute('href'), laso);
      assert.equal(await link.getAttribute('rel'), 'noopener noreferrer');
      assert.equal(await link.getAttribute('referrerpolicy'), 'no-referrer');
      assert.equal(await page.locator('#panel-feature-personal-cards form').count(), 0);
      assert.equal(await page.getByRole('button', { name: 'Approve card payment' }).count(), 0);
      await capture('pilot');
      if (!touch) await link.focus();
      assert.deepEqual(external, []);
      assert.deepEqual(cardsRequests, []);

      const newTab = context.waitForEvent('page');
      if (touch) await link.tap();
      else await page.keyboard.press('Enter');
      const destination = await newTab;
      await destination.getByRole('heading', { name: 'Simulated issuer destination' }).waitFor();
      assert.equal(await destination.evaluate(() => window.opener), null);
      assert.deepEqual(external, [{ url: laso, method: 'GET', body: null,
        referer: undefined, cookie: undefined, authorization: undefined }]);
      await destination.close();
      assert.equal(await link.isVisible(), true);
    } else {
      await heading('Cards are not available yet').waitFor();
      assert.equal(await link.count(), 0);
      assert.deepEqual(external, []);
    }
    assert.deepEqual(cardsRequests, []);
    assert.deepEqual(errors, []);
  } finally {
    await context.close();
  }
}

try {
  await check({ origin: 'https://app.zigs.app', width: 1440, height: 900, enabled: false });
  await check({ origin: staging, width: 1440, height: 900, enabled: true });
  await check({ origin: staging, width: 390, height: 844, enabled: true });
  console.log(`Laso handoff (${browserName}): public off, private staging link, no wallet data or payment calls.`);
} finally {
  await browser.close();
}
