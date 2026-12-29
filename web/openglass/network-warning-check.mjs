// Render the wallet's warning from validated synthetic local network pins. No relay or chain.
import assert from "node:assert/strict";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { browserOutput, launchTestBrowser } from "../../solspike/harness/browser-test.mjs";
import { overviewFixture, settleOverview } from "../../solspike/harness/overview-redesign-fixture.mjs";

process.chdir(fileURLToPath(new URL("../../", import.meta.url)));
const baseline = process.env.ZIGS_NETWORK_WARNING_BASELINE === "1";
const output = browserOutput(baseline ? "network-warning-before" : "network-warning-after");
const browser = await launchTestBrowser();
const context = await browser.newContext({ reducedMotion: "reduce" });
const page = await context.newPage();
page.setDefaultTimeout(6000);
const errors = [];
page.on("pageerror", error => errors.push(error.name));
const cases = [
  { name: "safety-confirmed", first: "testnet", confirmed: "mainnet", reported: "testnet", effective: "mainnet", mismatch: true },
  { name: "first-observed", first: "testnet", reported: "mainnet", effective: "testnet", mismatch: true },
  { name: "missing-reported-network", first: "testnet", confirmed: "testnet", effective: "testnet", mismatch: true },
  { name: "matching", first: "mainnet", confirmed: "testnet", reported: "testnet", effective: "testnet", mismatch: false },
  { name: "no-network-evidence", mismatch: false },
];

try {
  for (const [width, height, theme] of [[1440, 1000, "dark"], [390, 844, "light"]]) {
    await page.setViewportSize({ width, height });
    await overviewFixture(context, page, { messaging: true });
    for (const scenario of cases) {
      const source = await page.evaluate(async ({ scenario, theme }) => {
        const { state, ui } = await import("/app-state.js");
        const { cleanGroup } = await import("/app-groups.js");
        const { netConfirmed, signPins } = await import("/app-filter.js");
        const { draw } = await import("/app-loop.js");
        const id = state.gid;
        delete signPins["network:" + id];
        delete signPins["confirmednet:" + id];
        if (scenario.first) signPins["network:" + id] = scenario.first;
        if (scenario.confirmed) signPins["confirmednet:" + id] = scenario.confirmed;
        const record = { id, name: "Studio wallet", n: 3, t: 2, version: 3 };
        if (scenario.reported) record.network = scenario.reported;
        state.g = cleanGroup(id, record);
        state.groups = [state.g];
        state.wallet = { birthday: 4528000, address: (scenario.effective === "mainnet" ? "u1" : "utest1") + "q".repeat(180) };
        ui.tab = "settings";
        document.documentElement.dataset.theme = theme;
        draw();
        return { network: state.g.network, mismatch: !!state.g.networkMoved,
          first: signPins["network:" + id], confirmed: netConfirmed(id) };
      }, { scenario, theme });
      assert.deepEqual(source, { network: scenario.effective, mismatch: scenario.mismatch,
        first: scenario.first, confirmed: scenario.confirmed });
      const warning = page.getByRole("alert").filter({ hasText: /The store shows another network|The wallet record (does not match|is missing)/i });
      if (scenario.mismatch) {
        await warning.waitFor();
        const copy = await warning.innerText();
        if (baseline) assert.match(copy, /first this browser saw/);
        else {
          assert.match(copy, scenario.reported ? /does not match/ : /is missing its network/);
          assert.match(copy, new RegExp("Zcash " + (scenario.effective === "mainnet" ? "Mainnet" : "Testnet")));
          if (scenario.confirmed) assert.match(copy, /network confirmed by this wallet’s devices/);
          else assert.match(copy, /first network this browser recorded.*has no network confirmation/i);
          assert.match(copy, /Confirm the network with the other people who use this wallet/);
        }
        await settleOverview(page);
        await page.evaluate(() => window.scrollTo({ top: 0, behavior: "instant" }));
        await page.screenshot({ path: resolve(output, scenario.name + "-" + width + ".png"), fullPage: true, animations: "disabled" });
      } else assert.equal(await warning.count(), 0, scenario.name + " does not claim a mismatch");
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), true);
    }
  }
  assert.deepEqual(errors, []);
  console.log(baseline ? "Captured the network mismatch baseline." : "Verified five wallet network states at desktop and mobile widths.");
} finally {
  await browser.close();
}
