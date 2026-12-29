// Exercise the actual browser storage and locks without wallet boot or transaction submission.
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { launchTestBrowser } from "../../solspike/harness/browser-test.mjs";
import { overviewFixture } from "../../solspike/harness/overview-redesign-fixture.mjs";

process.chdir(fileURLToPath(new URL("../../", import.meta.url)));
const browser = await launchTestBrowser();
try {
  const context = await browser.newContext();
  const one = await context.newPage(), two = await context.newPage();
  const init = async (page) => {
    await overviewFixture(context, page, { messaging: true });
    await page.evaluate(async () => {
      const [engine, { setZ }, { setGkeys }, { solCreateStore }] = await Promise.all([
        import("/pkg/zigs_engine.js"), import("/app-engine.js"), import("/app-keystore.js"),
        import("/app-sol-create-store.js"),
      ]);
      await engine.default();
      setZ(engine);
      const scope = { gid: "synthetic-proposal-wallet", cluster: "devnet" };
      setGkeys({ [scope.gid]: btoa("s".repeat(32)).replace(/=+$/, "") });
      globalThis.proposalFixture = { scope, store: solCreateStore };
    });
  };
  await init(one);
  await init(two);
  await one.evaluate(() => {
    const f = globalThis.proposalFixture;
    f.first = f.store.run(f.scope, async () => {
      f.store.reserve(f.scope, { marker: "synthetic-reviewed-terms" });
      await new Promise((resolve) => { f.release = resolve; });
    });
  });
  await one.waitForFunction(() => !!globalThis.proposalFixture.release);
  await two.evaluate(() => {
    const f = globalThis.proposalFixture;
    f.second = f.store.run(f.scope, () => {
      f.entered = true;
      return f.store.load(f.scope);
    });
  });
  assert.equal(await two.evaluate(() => globalThis.proposalFixture.entered === true), false);
  await one.evaluate(async () => { globalThis.proposalFixture.release(); await globalThis.proposalFixture.first; });
  assert.deepEqual(await two.evaluate(() => globalThis.proposalFixture.second),
    { marker: "synthetic-reviewed-terms" });

  // A new page at the same origin represents a browser reload with the wallet reopened.
  const reopened = await context.newPage();
  await init(reopened);
  const retained = await reopened.evaluate(() => {
    const { scope, store } = globalThis.proposalFixture;
    const box = localStorage.getItem("zf-sol-create:" + scope.gid + ":" + scope.cluster);
    return { record: store.load(scope), separated: store.load({ ...scope, cluster: "mainnet" }),
      sealed: !box.includes("synthetic-reviewed-terms") };
  });
  assert.deepEqual(retained, {
    record: { marker: "synthetic-reviewed-terms" }, separated: null, sealed: true,
  });
  console.log("Verified sealed proposal storage, browser restart state and tab serialization.");
} finally {
  await browser.close();
}
