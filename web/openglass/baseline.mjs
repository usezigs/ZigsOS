// Opt-in inventory for isolated browser tests. Never capture live wallet data.
import { writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { fallbackEarnMarkets } from "../earn-model.js";
import { workspaceGroups } from "../workspace-pages.js";

function renderedControls() {
  const safe = value => (value || "").replace(/\s+/g, " ").trim()
    .replace(/\S+@\S+|https?:\S+|[\w-]{32,}|(?:\d{5} ){2,}\d+/g, "[masked]").slice(0, 110);
  const nodes = document.querySelectorAll([
    "button", "a[href]", "input", "select", "textarea", "summary", "dialog", "form", "nav",
    "[role]", "[title]", "[aria-live]", "[tabindex]", "[contenteditable=true]", "h1", "h2",
  ].join(","));
  const items = [];
  for (const node of nodes) {
    if (!node.checkVisibility({ visibilityProperty: true, opacityProperty: true })
        || node.closest("[inert],[hidden]")) continue;
    const rect = node.getBoundingClientRect();
    if (!rect.width || !rect.height) continue;
    const label = node.getAttribute("aria-label") || node.getAttribute("aria-labelledby")
      ?.split(/\s+/).map(id => document.getElementById(id)?.textContent).join(" ")
      || node.labels?.[0]?.innerText || node.title
      || (node.matches("button,a,summary,h1,h2,[role=tab],[role=menuitem]") && node.innerText);
    const group = node.closest("dialog,form,nav,[role=dialog],[data-key^=panel-]");
    items.push({
      tag: node.localName, role: node.getAttribute("role") || node.getAttribute("type") || "",
      key: safe(node.id || node.dataset.key), label: safe(label),
      group: safe(group?.id || group?.dataset.key || group?.localName),
      disabled: node.matches(":disabled,[aria-disabled=true]"),
      expanded: node.getAttribute("aria-expanded"), selected: node.getAttribute("aria-selected"),
      box: [rect.x, rect.y, rect.width, rect.height].map(Math.round),
    });
  }
  return { items, height: document.documentElement.scrollHeight, width: innerWidth,
    theme: document.documentElement.dataset.theme, viewportHeight: innerHeight };
}

// Wait for the intended feedback before recording a comparison frame.
export async function revealBaselineState(page, scene) {
  if (scene === "entry-offline") {
    await page.locator("#connection-status").waitFor();
  }
  if (scene === "swap-error" || scene === "swap-unsupported") {
    await page.locator("#swap-amount").fill("1");
    const hasText = scene === "swap-error" ? "quote is unavailable" : "pair has no route";
    const error = page.locator("#swap-error").filter({ hasText });
    await error.waitFor();
    await error.scrollIntoViewIfNeeded();
  }
}

export async function captureBaseline(page, output, scene) {
  const data = await page.evaluate(renderedControls);
  const file = resolve(output, scene + "-" + data.theme + "-" + data.width);
  await page.screenshot({
    path: file + ".png", animations: "disabled",
    mask: [page.locator(".safety,.qr,.secret-link,input[type=password],.addr-full,.safety-number")],
    maskColor: "#343b45",
  });
  writeFileSync(file + ".json", JSON.stringify({ scene, ...data }));
}

async function openTab(page, tab) {
  await page.evaluate(async id => {
    document.documentElement.dataset.walletPlans = "1";
    (await import("/app-state.js")).ui.tab = id;
    (await import("/app-loop.js")).draw();
  }, tab);
}

// The standalone catalogue and the integrated wallet have different access rules.
export async function additionalScenes(page, matrix) {
  const tabs = ["portfolio", "members", "messages", "send", "requests", "manual-batch",
    "connected-sites", "business-invitation", "feature-plans", "feature-spend",
    "feature-personal-cards", "feature-spend-flexa", "feature-spend-giftcards"];
  for (const [, entries] of workspaceGroups.slice(1)) {
    for (const { id } of entries) {
      const root = id === "business" || id === "enterprise";
      tabs.push("feature-" + id + (root ? "-overview" : ""));
    }
  }
  for (const tab of tabs) await matrix("route-" + tab, () => openTab(page, tab));
  await entryScenes(page, matrix);
  await preferenceScenes(page, matrix);
  for (const { id, title } of fallbackEarnMarkets().markets) {
    await matrix(id.replace(/^zigs-/, "earn-"), async () => {
      await openTab(page, "earn");
      const tab = page.locator(".earn-tab").filter({ hasText: title });
      await tab.click();
      await tab.and(page.locator('[aria-selected="true"]')).waitFor();
    }, { staticView: false });
  }
}

async function entryScenes(page, matrix) {
  for (const scene of ["welcome", "ownership", "personal", "team", "plan"]) {
    await matrix("first-" + scene, async () => {
      await page.evaluate(async plans => {
        const { state } = await import("/app-state.js");
        (await import("/app-groups.js")).setDb({});
        (await import("/app-keystore.js")).setGkeys({});
        Object.assign(state, { g: null, gid: null, wallet: null, groups: [] });
        document.documentElement.dataset.walletPlans = plans ? "1" : "0";
        const { planState } = await import("/app-plan-state.js");
        planState.campaign = { available: true, claimed: 0, reserved: 0 };
        planState.campaignAt = Date.now();
        (await import("/app-loop.js")).draw();
      }, scene === "plan");
      const button = name => page.getByRole("button", { name, exact: true });
      await button("Create a wallet").waitFor();
      if (scene === "welcome") return;
      await button("Create a wallet").press("Enter");
      await button("My Team").waitFor();
      if (scene === "ownership") return;
      await button(scene === "personal" ? "Just Me" : "My Team").press("Enter");
      await button("My Team").waitFor({ state: "hidden" });
    }, { staticView: false });
  }
}

async function preferenceScenes(page, matrix) {
  await matrix("home-hidden", async () => {
    await page.locator("#zigs-privacy-mode-toggle").click();
    await page.locator('#zigs-privacy-mode-toggle[aria-pressed="true"]').waitFor();
    await page.evaluate(() => localStorage.removeItem("zigs.privacyMode"));
  }, { staticView: false });
  const panels = {
    memos: "Incoming payment memos", providers: "Data providers and privacy",
    messaging: "Zcash messaging account", guides: "Guides & frequently asked questions",
    diagnostics: "Diagnostics", status: "Browser status",
  };
  for (const [name, title] of Object.entries(panels)) {
    await matrix("settings-" + name, async () => {
      await openTab(page, "settings");
      const summary = page.locator("summary.preference-row").filter({ hasText: title }).first();
      await summary.click();
      await summary.locator("xpath=..").evaluate(el => {
        if (!el.open) throw new Error("Preference did not open");
      });
    });
  }
}
