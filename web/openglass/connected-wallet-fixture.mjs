// Only the wallet's network and public Solana controller are substituted.
import { readFile } from "node:fs/promises";

export async function websiteTransferVector() {
  const message = await readFile(new URL("../../wasm-sol/vectors/plain/mainnet-s2-send-sol.msg", import.meta.url));
  return Buffer.concat([message, Buffer.alloc(message[1] * 64)]).toString("base64");
}

export async function seedConnectedWallet(page, { memoryStore = false } = {}) {
  await page.evaluate(async ({ memoryStore, wire }) => {
    const engine = await import("/pkg/zigs_engine.js");
    await engine.default();
    (await import("/app-engine.js")).setZ(engine);
    const keys = await import("/app-keystore.js"), { state, ui } = await import("/app-state.js");
    const { newRoom } = await import("/chat.js");
    keys.setGkeys({ [state.gid]: newRoom().key });
    if (memoryStore) {
      const saved = new Map();
      keys.setIdb(async (_mode, fn) => fn({ get: key => saved.get(key), put: (value, key) => saved.set(key, value) }));
      globalThis.__savedSites = saved;
    }
    state.g.network = "mainnet";
    const { signPins } = await import("/app-filter.js");
    signPins["confirmednet:" + state.gid] = "mainnet";
    delete signPins["solmode:" + state.gid];
    const sol = await import("/app-sol.js");
    sol.overviewFixturePlain();
    const { plainSol } = sol;
    const { frostId } = await import("/util.js");
    const { COLLECTIONS } = await import("/sol/docs.js");
    const { LOOK_TITLE, PROPOSALS_KEY, closeLook, pendingRows, publicActivityRows, rowsOf } = await import("/sol/plain/sends.js");
    const { sendList } = await import("/sol/plain/sendview.js");
    const { SESSIONS, sameProposal } = await import("/sol/plain/sessions.js");
    const { hexOfBytes, sendSolIntent } = await import("/sol/plain/intent.js");
    const program = "synthetic-mainnet-plain";
    const seats = [1, 2, 3], local = [1, 3];
    const verifyingShares = Object.fromEntries(seats.map(seat => [frostId(seat), `synthetic-public-${seat}`]));
    const publicKeyPackage = { verifying_shares: verifyingShares };
    const done = { groupKey: "11".repeat(32), publicKeyPackage: JSON.stringify(publicKeyPackage),
      cluster: "mainnet-plain", program };
    const seatSecrets = Object.fromEntries(local.map(seat => {
      const identifier = frostId(seat);
      return [seat, { sol: { groupKey: done.groupKey, publicKeyPackage, solSeed: "synthetic-presence-only",
        keyPackage: { identifier, verifying_share: verifyingShares[identifier] } } }];
    }));
    const c = plainSol.ctl;
    Object.assign(c, { wallet: { mode: "plain", label: "mainnet-plain", program },
      host: { ...sol.solHost(), mode: "plain", seatIds: () => seats, localSeats: () => local,
        canWriteAs: seat => local.includes(seat), sec: (_gid, seat) => seatSecrets[seat] ?? {} },
      docs: { ...c.docs, soldone: { 1: done, 2: done, 3: done },
        solfee: { 2: { key: "22".repeat(32), cluster: "mainnet-plain" } } },
      loaded: Object.fromEntries([...COLLECTIONS, SESSIONS].map(name => [name, true])),
      sessions: [], commits: {}, fails: new Map(),
      balances: { sol: 2000000000n, at: Date.now() } });
    const rows = [{ name: "intent", label: "Action", value: "send-sol" },
      { name: "units", label: "Base units", value: "100000000" },
      { name: "symbol", label: "Asset", value: "SOL" },
      { name: "fee", label: "Fee lamports", value: "10000" },
      { name: "rent", label: "Rent lamports", value: "0" },
      { name: "recipient", label: "To", value: "11111111111111111111111111111111" }];
    const requests = { prepared: [], proposed: [], approvals: [] };
    globalThis.connectedWalletFixture = requests;
    plainSol.prepareWebsiteTransfer = async (origin, transfer) => {
      requests.prepared.push({ origin, transfer });
      return { transaction: wire, expiresAt: Date.now() + 120_000 };
    };
    plainSol.reviewWebsiteTransfer = async () => {
      if (requests.reviewFailure) throw new Error(requests.reviewFailure);
      return { rows };
    };
    plainSol.proposeWebsiteTransfer = async (origin, transaction, confirmedRows) => {
      requests.proposed.push({ origin, transaction, rows: confirmedRows });
      const id = "synthetic-site-proposal-" + requests.proposed.length;
      const intent = hexOfBytes(sendSolIntent(0, "22".repeat(32), "00".repeat(32), 100000000n));
      c.sessions.unshift({ id, intent, message: "aa", feeSig: "00".repeat(64),
        createdAt: Date.now(), by: 2, status: "collecting" });
      return id;
    };
    plainSol.sendRow = id => rowsOf(c).find(row => row.id === id);
    plainSol.activity = () => publicActivityRows(c);
    plainSol.pendingRows = () => pendingRows(c);
    plainSol.pending = () => pendingRows(c).length;
    plainSol.view = () => sendList(c, {
      // These effects only record the explicit UI action. They do not touch a signer or network.
      review(id, seat) {
        const row = rowsOf(c).find(row => row.id === id);
        if (!row?.seats.includes(seat)) throw new Error("Unexpected fixture review");
        const session = c.sessions.find(row => row.id === id);
        c.look = { id, seat, ss: { ...session }, step: "shown", result: { rows } };
        c.host.focusAfter(LOOK_TITLE, true);
        c.host.render();
      },
      approve(id, seat) {
        if (c.look?.id !== id || c.look.seat !== seat || !sameProposal(c.sessions, c.look.ss) || c.commits[id]?.[seat])
          throw new Error("Unexpected fixture approval");
        requests.approvals.push({ id, seat });
        (c.commits[id] ??= {})[seat] = {};
        c.look = null;
        c.host.focusAfter(PROPOSALS_KEY, true);
        c.host.render();
      },
      close: () => closeLook(c),
    });
    requests.setOutcome = (id, status, { outcome, uncertain = false } = {}) => {
      const session = c.sessions.find(row => row.id === id);
      Object.assign(session, { status, outcome });
      c.fails.set("send:" + id, Number(uncertain));
    };
    window.addEventListener("message", event => {
      if (event.source === window && event.origin === location.origin && event.data?.target === "zigs-wallet-v1"
        && event.data.type === "connector-confirmed") requests.ready = true;
    });
    (await import("/app-connected-sites.js")).installSiteConnector();
    ui.tab = "connected-sites";
    (await import("/app-loop.js")).draw();
  }, { memoryStore, wire: await websiteTransferVector() });
}
