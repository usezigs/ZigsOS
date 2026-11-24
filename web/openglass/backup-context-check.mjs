// Exercise the real save/check dialog renderers with synthetic scope and no files or passphrases.
import assert from "node:assert/strict";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { browserOutput, launchTestBrowser } from "../../solspike/harness/browser-test.mjs";
import { overviewFixture, settleOverview } from "../../solspike/harness/overview-redesign-fixture.mjs";

process.chdir(fileURLToPath(new URL("../../", import.meta.url)));
const baseline = process.env.ZIGS_BACKUP_CONTEXT_BASELINE === "1";
const output = browserOutput(baseline ? "backup-context-before" : "backup-context-after");
const browser = await launchTestBrowser();
const context = await browser.newContext({ reducedMotion: "reduce" });
const page = await context.newPage();
page.setDefaultTimeout(6000);
const errors = [];
page.on("pageerror", error => errors.push(error.name));

const cases = [
  { name: "zec-save", network: "mainnet", scope: "Zcash Mainnet", title: "Back up device 2" },
  { name: "zec-check", network: "testnet", scope: "Zcash Testnet", title: "Check saved ZEC file" },
  { name: "sol-save", network: "testnet", cluster: "devnet", scope: "Solana Devnet", title: "Back up the Solana part of device 2" },
  { name: "sol-check", network: "mainnet", cluster: "mainnet-plain", scope: "Solana Mainnet", title: "Check saved SOL file" },
  { name: "personal-save", network: "mainnet", title: "Back up the personal account" },
];

try {
  for (const [width, height, theme] of [[1440, 1000, "dark"], [390, 844, "light"]]) {
    await page.setViewportSize({ width, height });
    await overviewFixture(context, page, { messaging: true });
    for (const scenario of cases) {
      await page.evaluate(async ({ scenario, theme }) => {
        const { state, ui } = await import("/app-state.js");
        const { draw } = await import("/app-loop.js");
        const { backupWords } = await import("/sol/backup.js");
        const { signPins } = await import("/app-filter.js");
        const gid = state.gid;
        state.g.name = "Studio wallet";
        state.g.network = scenario.network;
        signPins["confirmednet:" + gid] = scenario.network;
        ui.tab = "recovery-files";
        if (scenario.name.endsWith("-check")) {
          ui.backup = { check: true, gid, seat: 2,
            chain: scenario.name.startsWith("sol-") ? "sol" : "zec",
            cluster: scenario.cluster, busy: false, file: null, error: "" };
        } else if (scenario.name === "sol-save") {
          const c = { gid, host: { state, localSeats: () => [], sec: () => null },
            wallet: { cluster: scenario.cluster, mode: "pool" } };
          ui.backup = { words: backupWords(c, 2), made: false, busy: false };
        } else if (scenario.name === "personal-save") {
          ui.backup = { personal: true, made: false, busy: false };
        } else ui.backup = { seat: 2, made: false, busy: false };
        document.documentElement.dataset.theme = theme;
        draw();
      }, { scenario, theme });
      const dialog = page.getByRole("dialog", { name: scenario.title, exact: true });
      await dialog.waitFor();
      const scope = dialog.locator("#backup-wallet-scope");
      if (baseline || !scenario.scope) assert.equal(await scope.count(), 0);
      else {
        assert.equal(await scope.innerText(), "Studio wallet · " + scenario.scope);
        assert.ok((await dialog.getAttribute("aria-describedby")).split(" ").includes("backup-wallet-scope"));
      }
      if (scenario.name.endsWith("-check")) {
        assert.match(await dialog.innerText(), /device 2/i);
        assert.equal(await dialog.getByText("No file selected", { exact: true }).isVisible(), true);
      }
      assert.equal(await dialog.getByLabel("Passphrase", { exact: true }).inputValue(), "");
      assert.equal(await dialog.evaluate(el => el.scrollWidth <= el.clientWidth + 1), true);
      await settleOverview(page);
      await page.screenshot({ path: resolve(output, scenario.name + "-" + width + ".png"), animations: "disabled" });
      await dialog.getByRole("button", { name: "Cancel", exact: true }).click();
      await dialog.waitFor({ state: "detached" });
    }
  }
  assert.deepEqual(errors, []);
  console.log(baseline ? "Captured wallet backup dialog baseline." : "Verified five save/check scopes and cancellation at desktop and mobile widths.");
} finally {
  await browser.close();
}
