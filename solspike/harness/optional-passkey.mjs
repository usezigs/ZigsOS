// Explicit opt-out checks use temporary unfunded stores and real local ceremony handlers.
import { openBrowserWallet } from "./browser-test.mjs";
import { readyCeremonyOverview } from "./ceremony-browser.mjs";
import { layout, navigation, palette, settled, THEMES, WIDTHS } from "./premium-visuals.mjs";
import { installAuthenticator, unlockIfNeeded } from "./passkey-ui.mjs";

export const button = (page, name) => page.getByRole("button", { name, exact: true });
export const NEXT = "Continue to review";
export const SKIP = "Skip for now";
const RETURN = "Back to protection";
export const WARNING =
  /Your signing share will be saved in this browser without passkey encryption/;
export const continuationBlocked = async (page) => !await button(page, NEXT).count()
  || await button(page, NEXT).isDisabled();

export async function protectionFacts(page) {
  return page.evaluate(async () => {
    const k = await import("/app-keystore.js"), { state } = await import("/app-state.js");
    return { protected: k.passkeyProtected(), ready: k.setupProtectionReady?.() || false,
      canSkip: k.canSkipPasskeyProtection?.() || false,
      sealed: !!localStorage.getItem("zf-vault"), groups: state.groups.length,
      secrets: Object.keys(k.secrets).length,
      plain: ["zf-secrets", "zf-keys", "zf-chats"].some((key) =>
        !!localStorage.getItem(key)),
      shares: Object.values(k.secrets).filter((share) => !!share.keyPackage).length };
  });
}

export async function protectionMatrix(page, qa, scene) {
  for (const width of WIDTHS) {
    await page.setViewportSize({ width, height: width < 768 ? 844 : 900 });
    for (const theme of THEMES) {
      await palette(page, theme); await layout(page, qa, scene + " " + width + " " + theme.name);
      if (["dark", "light"].includes(theme.name))
        await qa.capture(page, scene + "-" + width + "-" + theme.name);
    }
  }
}

async function doubleText(page, qa, scene) {
  await page.evaluate(() => {
    const nodes = [...document.querySelectorAll("body *")];
    window.__optionalSizes = nodes.map((n) => [n, n.style.fontSize, getComputedStyle(n).fontSize]);
    for (const [node, , size] of window.__optionalSizes)
      node.style.fontSize = parseFloat(size) * 2 + "px";
  });
  await layout(page, qa, scene + " actual 200% text");
  const action = button(page, scene === "warning" ? "Continue without protection"
    : qa.after ? "Protect this device" : "Protect this browser");
  await action.evaluate((node) => node.scrollIntoView({ block: "center" }));
  qa.check(await action.isVisible(), scene + " 200% action remains reachable by internal scroll");
  await qa.capture(page, scene + "-320-double-text");
  await page.evaluate(() => {
    for (const [node, value] of window.__optionalSizes) if (node.isConnected)
      node.style.fontSize = value;
    delete window.__optionalSizes;
  });
}

export async function protectionPreferences(page, qa, scene) {
  await page.setViewportSize({ width: 320, height: 844 }); await palette(page, THEMES[0]);
  await doubleText(page, qa, scene);
  await page.emulateMedia({ forcedColors: "active", reducedMotion: "reduce" });
  await layout(page, qa, scene + " forced colors");
  await qa.capture(page, scene + "-forced-colors");
  qa.check(await page.evaluate(() => matchMedia("(prefers-reduced-motion:reduce)").matches
    && !document.getAnimations().some((animation) => animation.playState === "running")),
  scene + " reduced motion keeps security guidance static");
  await page.emulateMedia({ forcedColors: "none", reducedMotion: "reduce" });
}

export async function openPreparation(page, qa) {
  await button(page, "Create a wallet").click();
  if (!qa.after) return;
  await button(page, "Just Me").click();
  await page.locator('[data-key="rule-3-2"]').check();
  await button(page, "Use this arrangement").press("Enter");
}

async function showSkipWarning(page) {
  await button(page, SKIP).click();
  await page.getByText(WARNING).waitFor();
}
export async function acknowledge(page, qa) {
  await showSkipWarning(page);
  await confirmSkip(page, qa);
}
async function confirmSkip(page, qa) {
  await button(page, "Continue without protection").press("Enter");
  await settled(page);
  const facts = await protectionFacts(page);
  qa.check(facts.ready && !facts.protected && !facts.sealed,
    "one explicit skip enables an honestly unprotected new entry");
  qa.check(await page.locator(".device-protection[data-motion-value=verified]").count() === 0,
    "unprotected entry never renders the verified passkey status mark");
}

export async function confirmationChecks(page, qa) {
  qa.check(await continuationBlocked(page), "default create continuation is blocked");
  const facts = await protectionFacts(page);
  qa.check(!facts.ready && !facts.protected && !facts.sealed && !facts.secrets && !facts.groups,
    "opening setup creates no wallet, signing share, vault or acknowledgement");
  await showSkipWarning(page);
  qa.check(!(await protectionFacts(page)).ready && await continuationBlocked(page),
    "Skip for now does not grant consent before confirmation");
  await protectionMatrix(page, qa, "warning");
  await protectionPreferences(page, qa, "warning");
  await page.keyboard.press("Escape"); await settled(page);
  qa.check(await button(page, SKIP).evaluate((node) => node === document.activeElement),
    "Escape cancels the warning and returns focus to Skip");
  qa.check(await continuationBlocked(page), "Escape does not acknowledge unprotected entry");
  await button(page, SKIP).click(); await settled(page);
  await button(page, RETURN).click(); await settled(page);
  qa.check(await button(page, SKIP).evaluate((node) => node === document.activeElement),
    "safer return cancels and restores focus to Skip");
  qa.check(!(await protectionFacts(page)).ready, "safer return does not acknowledge opt-out");
  await showSkipWarning(page);
  await confirmSkip(page, qa);
  qa.check(await page.getByRole("heading", { name: "Review your wallet", exact: true })
    .isVisible(), "explicit confirmation opens the wallet review");
  await page.reload(); await openBrowserWallet(page);
  await page.locator(".welcome").waitFor();
  await openPreparation(page, qa);
  qa.check(await continuationBlocked(page) && !(await protectionFacts(page)).ready,
    "reload clears tab consent and restores the protection choice for a new wallet");
}

export async function createUnprotected(page, qa) {
  await page.evaluate(async () => {
    const engine = await import("/app-engine.js");
    engine.setZ({ ...engine.Z, latestHeight: async () => 4500000 });
  });
  await page.getByRole("heading", { name: "Get your devices ready", exact: true }).waitFor();
  qa.check(!(await protectionFacts(page)).protected && await page.locator("#my-name").isVisible()
    && await page.locator('.device-protection[data-motion-value="verified"]').count() === 0,
  "unprotected device step remains usable without a verified-passkey claim");
  await page.evaluate(async () => { (await import("/app-state.js")).ui.net = "testnet"; });
  await page.locator("#my-name").fill("Everyday browser");
  await acknowledge(page, qa);
  await page.getByRole("heading", { name: "Review your wallet", exact: true }).waitFor();
  await page.locator("#g-name").fill("Optional protection wallet");
  const protection = page.locator('[data-key="review-row-protection"]');
  qa.check(await protection.getByText("No passkey protection", { exact: true }).isVisible(),
    "final review truthfully identifies the skipped browser protection");
  qa.check(await page.locator("#g-sol").count() === 0,
    "The isolated test wallet keeps its configured chain setup");
  await page.waitForTimeout(420);
  await page.getByRole("dialog")
    .getByRole("button", { name: "Start wallet setup", exact: true }).click();
  await page.getByRole("heading", { name: "Connect your second device", exact: true }).waitFor();
  const facts = await protectionFacts(page);
  qa.check(!facts.protected && !facts.sealed && facts.plain && facts.secrets === 1,
    "actual creation uses the existing unencrypted local path with truthful protection status");
  return page.evaluate(async () => (await import("/app-links.js"))
    .inviteLink((await import("/app-state.js")).state.gid));
}

export async function joinUnprotected(page, qa, invite, seat) {
  await page.goto(invite); await openBrowserWallet(page);
  await page.getByRole("heading", { name: "You’re invited to join Optional protection wallet",
    exact: true }).waitFor();
  await button(page, "Continue to device setup").press("Enter");
  await page.evaluate(async () => {
    const engine = await import("/app-engine.js");
    engine.setZ({ ...engine.Z, latestHeight: async () => 4500000 });
  });
  const action = button(page, "Join as device " + seat);
  qa.check(await action.isDisabled(), "new join is blocked before explicit confirmation");
  await acknowledge(page, qa);
  await page.locator("#seat-name").fill(seat === 2 ? "Second browser" : "Reserve browser");
  await action.click();
  await page.waitForFunction(async (device) => {
    const { state } = await import("/app-state.js");
    const { sec } = await import("/app-keystore.js");
    return !!sec(state.gid, device)?.uid && !!localStorage.getItem("zf-secrets");
  }, seat);
  const facts = await protectionFacts(page);
  qa.check(!facts.protected && !facts.sealed && facts.plain && facts.secrets === 1,
    "actual join keeps its new share unencrypted without a false protected badge");
}

export async function finishUnprotected(pages, qa) {
  for (const page of pages) await page.getByRole("heading", {
    name: "Check that every device shows the same code", exact: true }).waitFor();
  const digits = await Promise.all(pages.map((page) => page.locator(".safety").innerText()));
  qa.check(new Set(digits).size === 1 && digits[0].replace(/\D/g, "").length === 30,
    "unprotected path retains the complete matching 30-digit ceremony check");
  for (const page of pages) {
    qa.check(await button(page, "Codes match").isDisabled(),
      "each unprotected signer still requires the full-number acknowledgement");
    await page.getByRole("checkbox", {
      name: "I compared all 30 digits on every device.", exact: true }).check();
  }
  for (const page of pages) await button(page, "Codes match").click();
  for (const page of pages) {
    await readyCeremonyOverview(page);
    await page.getByRole("heading", { name: "Your assets", exact: true }).waitFor();
  }
  qa.check((await protectionFacts(pages[0])).shares === 1,
    "real unfunded 2-of-3 ceremony completes through the existing signing engine");
  await qa.capture(pages[0], "unprotected-overview");
}

export async function replacementAndReload(page, qa) {
  await page.reload(); await openBrowserWallet(page);
  await page.getByRole("heading", { name: "Your assets", exact: true })
    .waitFor();
  qa.check(!(await protectionFacts(page)).ready && (await protectionFacts(page)).shares === 1,
    "existing wallet stays accessible after opt-out consent resets on reload");
  await navigation(page, "recovery");
  await page.locator("#security-advanced>summary").click();
  await button(page, "Change devices").click();
  await page.getByRole("heading", { name: "Change devices", exact: true }).waitFor();
  const create = button(page, "Create new wallet");
  qa.check(await create.isDisabled(), "replacement wallet is protected-first after reload");
  await acknowledge(page, qa);
  qa.check(await create.isEnabled(), "explicit acknowledgement applies to replacement entry");
  await qa.capture(page, "replacement-unprotected");
  await button(page, "Cancel").click();
  await page.getByRole("heading", { name: "Change devices", exact: true })
    .waitFor({ state: "hidden" });
  await settled(page);
}

export async function laterProtection(page, qa) {
  await installAuthenticator(page); await navigation(page, "settings");
  const before = await protectionFacts(page);
  await button(page, "Enable passkey protection").click();
  await button(page, "Lock now").waitFor(); await settled(page);
  const facts = await protectionFacts(page);
  qa.check(facts.protected && facts.sealed && !facts.plain && facts.shares === before.shares,
    "later verified passkey activation migrates existing shares and removes covered plaintext "
      + JSON.stringify({ before, after: facts }));
  await qa.capture(page, "later-protected-settings");
  await page.reload(); await openBrowserWallet(page);
  await page.getByRole("heading", { name: "Zigs is locked", exact: true })
    .waitFor();
  await unlockIfNeeded(page, qa.check);
  qa.check((await protectionFacts(page)).protected
    && (await protectionFacts(page)).shares === before.shares,
  "same virtual passkey reopens the migrated share after reload");
}
