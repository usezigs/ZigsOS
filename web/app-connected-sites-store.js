// Grants contain financial linkage. Keep them encrypted in the existing wallet database.
import { Z } from "./app-engine.js";
import { gkeys, idb, lockedElsewhere, lockedVault } from "./app-keystore.js";
import { exclusive } from "./app-kit.js";
import { readSiteGrant, siteOrigin } from "./connected-sites-model.js";

function secret(gid) {
  if (lockedVault || lockedElsewhere() || !gkeys[gid] || !Z) throw new Error("Unlock this wallet to manage website access.");
  return gkeys[gid];
}
async function load(gid) {
  const key = secret(gid), box = await idb("readonly", store => store.get("sites:" + gid));
  if (!box) return [];
  const value = JSON.parse(Z.secretOpen(key, "sites-v1\n" + gid, box));
  if (!Array.isArray(value) || value.length > 100) throw new Error("The connected-site record could not be read. Its saved copy was kept.");
  return value.map(v => readSiteGrant(v, gid));
}
async function change(gid, update) {
  return exclusive("sites:" + gid, async () => {
    const key = secret(gid), next = update(await load(gid)).map(v => readSiteGrant(v, gid));
    if (next.length > 100) throw new Error("Disconnect a website before adding another connection.");
    const box = Z.secretSeal(key, "sites-v1\n" + gid, JSON.stringify(next));
    if (secret(gid) !== key) throw new Error("The wallet locked. No access change was saved.");
    await idb("readwrite", store => store.put(box, "sites:" + gid));
    return next;
  });
}
export const connectedSitesStore = {
  load,
  async binding(gid) {
    const key = secret(gid), box = await idb("readonly", store => store.get("site-binding:" + gid));
    if (!box) return null;
    const value = JSON.parse(Z.secretOpen(key, "site-binding-v1\n" + gid, box));
    if (typeof value?.origin !== "string" || siteOrigin(value.origin) !== value.origin || Object.keys(value).length !== 1)
      throw new Error("The website-account binding is damaged. Its saved copy was kept.");
    return value.origin;
  },
  async bind(gid, origin) {
    if (siteOrigin(origin) !== origin) throw new Error("The website origin is invalid.");
    const existing = await this.binding(gid);
    if (existing && existing !== origin) throw new Error("This wallet is reserved for another website.");
    const key = secret(gid), box = Z.secretSeal(key, "site-binding-v1\n" + gid, JSON.stringify({ origin }));
    await idb("readwrite", store => store.put(box, "site-binding:" + gid));
  },
  grant: value => change(value.walletId, rows => [value, ...rows.filter(r => r.origin !== value.origin)]),
  revoke: (gid, origin) => change(gid, rows => rows.filter(r => r.origin !== origin)),
};
