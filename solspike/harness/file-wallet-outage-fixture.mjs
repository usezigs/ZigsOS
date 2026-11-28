import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { launchPersistentChromium } from "./browser-test.mjs";

const button = (page, name) => page.getByRole("button", { name, exact: true });
const sealedWallet = async page => page.evaluate(async () => {
  const { passkeyProtected } = await import("/app-keystore.js");
  return passkeyProtected() && !!localStorage.getItem("zf-vault") &&
    ["zf-secrets", "zf-keys"].every(key => localStorage.getItem(key) === null);
});

async function installWalletReadiness(page) {
  await page.evaluate(async () => {
    const [{ state }, { myVerified }, solana, { sec }] = await Promise.all([
      import("/app-state.js"), import("/app-dkg.js"), import("/app-sol.js"),
        import("/app-keystore.js"),
    ]);
    const solanaReady = () => !!solana.sol?.ctl?.docs?.soldone?.[1]?.pda;
    const restoredReady = seat => !!sec(state.gid, seat)?.sol?.keyPackage
      && !sec(state.gid, seat)?.combinedRestorePending;
    globalThis.testOutageReadiness = seat => ({
      zcash: !!state.wallet?.address && myVerified(),
      solana: solanaReady(),
      restoredSolana: restoredReady(seat),
    });
  });
}

const walletIdentity = async page => page.evaluate(async () => {
  const { state } = await import("/app-state.js");
  const { mySeatSecrets } = await import("/app-keystore.js");
  const { myVerified } = await import("/app-dkg.js");
  const { sol } = await import("/app-sol.js");
  const findSolana = () => sol?.ctl?.docs?.soldone?.[1];
  const solana = findSolana();
  return {
    id: state.gid, threshold: state.g?.t, total: state.g?.n,
    address: state.wallet?.address, solana: solana?.pda, cluster: solana?.cluster,
    verified: myVerified(), seats: mySeatSecrets(state.gid).map(([seat]) => seat),
  };
});

export async function outageProfiles(entry, { startHost, stopHost, requestCount }) {
  const root = await mkdtemp(join(tmpdir(), "zigs-wallet-outage-"));
  const credentials = [0, 1].map(() => ({
    id: [...randomBytes(16)], prfKey: [...randomBytes(32)], origin: new URL(entry).origin,
  }));
  const contexts = new Set();
  let sockets = 0;

  async function open(index, offline = false) {
    const mobile = index === 1;
    const context = await launchPersistentChromium(join(root, "device-" + index), {
      isMobile: mobile, hasTouch: mobile, acceptDownloads: true, reducedMotion: "reduce",
      viewport: mobile ? { width:390, height:844 } : { width:1440, height:900 },
    });
    contexts.add(context);
    context.on("close", () => contexts.delete(context));
    const watch = page => page.on("websocket", () => sockets++);
    context.on("page", watch);
    for (const page of context.pages()) watch(page);
    // CDP virtual authenticators are browser-process scoped. Keep a synthetic PRF provider
    // stable across the process restart while exercising the real browser vault and storage.
    await context.addInitScript(({ id, prfKey, origin }) => {
      if (location.origin !== origin) return;
      const bytes = value => new Uint8Array(ArrayBuffer.isView(value)
        ? value.buffer.slice(value.byteOffset, value.byteOffset + value.byteLength) : value);
      Object.defineProperty(navigator, "credentials", { value: {
        async create({ publicKey }) {
          if (publicKey.authenticatorSelection?.userVerification !== "required" ||
            bytes(publicKey.challenge).length !==
              32) throw new Error("Unexpected registration request.");
          return { rawId: Uint8Array.from(id),
            getClientExtensionResults: () => ({ prf:{ enabled:true } }) };
        },
        async get({ publicKey }) {
          const allowed = publicKey.allowCredentials?.[0];
          const salt = publicKey.extensions?.prf?.eval?.first;
          const validRequest = () => publicKey.userVerification === "required"
            && bytes(publicKey.challenge).length === 32 && allowed
            && bytes(allowed.id).every((value, i) => value === id[i])
            && bytes(allowed.id).length === id.length && salt && bytes(salt).length === 32;
          if (!validRequest()) throw new Error("Unexpected assertion request.");
          const raw = Uint8Array.from(globalThis.__outageWrongPrf ? id : prfKey);
          const key = await crypto.subtle.importKey("raw", raw, { name:"HMAC", hash:"SHA-256" },
            false, ["sign"]);
          const first = await crypto.subtle.sign("HMAC", key, bytes(salt));
          return { getClientExtensionResults: () => ({ prf:{ results:{ first } } }) };
        },
      } });
    }, credentials[index]);
    if (offline) await context.setOffline(true);
    return context;
  }

  return {
    open, verify: devices => verifyOutage(devices, { root, entry, open, startHost, stopHost,
      requestCount, getSockets: () => sockets }),
    async close() {
      await Promise.all([...contexts].map(context => context.close()));
      await rm(root, {recursive:true, force:true});
    },
  };
}

function hasVerifiedWallets(identity) {
  return identity.id && identity.address && identity.solana && identity.verified;
}

function verifyEnrolledIdentities(ready) {
    for (const [index, identity] of ready.entries()) {
      assert.ok(hasVerifiedWallets(identity), "The enrolled device has verified both wallets.");
      assert.ok(identity.threshold === 2 && identity.total === 2 && identity.seats.length === 1 &&
        identity.seats[0] === index + 1 && identity.cluster === "mainnet-private");
    }
}

async function prepareRecoveryFiles(devices, root, passphrase) {
    const recoveryFiles = [];
    for (const [index, device] of devices.entries()) {
      const recoveryFile = join(root, "disposable-device-" + (index + 1) + ".zigsbackup");
      const downloaded = device.waitForEvent("download");
      assert.ok(await device.evaluate(async ({ seat, passphrase }) =>
        (await import("/app-backups.js")).saveBackup(seat, passphrase), { seat:index + 1,
          passphrase }));
      await (await downloaded).saveAs(recoveryFile);
      recoveryFiles.push(recoveryFile);
    }
    const phone = devices[1];
    const oldFile = join(root, "old-device.zigsbackup");
    const oldContents = await phone.evaluate(async pass => {
      const { deviceBackupText } = await import("/app-backups.js");
      const { deviceBackup } = await import("/device-backup.js");
      const { engineOffThread, Z } = await import("/app-engine.js");
      const { checkFilePairing } = await import("/file-setup-store.js");
      const payload = JSON.parse(await deviceBackupText(2));
      if (payload.version !== 2 ||
        !payload.pairing) throw new Error("New files must carry signed pairing history.");
      const damaged = structuredClone(payload.pairing);
      damaged.peer[1] = "";
      let refused = false;
      try { await checkFilePairing(damaged, payload.zcash, payload.solana, Z); }
      catch { refused = true; }
      if (!refused) throw new Error("Incomplete pairing evidence was accepted.");
      return engineOffThread("backupSeal", pass, JSON.stringify(deviceBackup(payload.zcash,
        payload.solana)));
    }, passphrase);
    await writeFile(oldFile, oldContents, { mode: 0o600 });
    console.log("Saved both enrolled devices' encrypted recovery files before simulating " +
      "storage loss.");
    for (const page of devices) {
      assert.ok(await page.evaluate(async () => (await import("/app-shell.js")).protectThisDevice(
        )),
        "The enrolled device sealed its actual wallet data.");
      assert.ok(await sealedWallet(page));
    }

    return { recoveryFiles, oldFile };
}

function coldSolanaMatches(before, after) {
  for (const key of ["id","threshold","total","address","verified","seats"]) {
    assert.ok(JSON.stringify(after[key]) === JSON.stringify(before[key]),
      "Cold restart changed the wallet's " + key + ".");
  }
  return after.solana === before.solana && after.cluster === before.cluster;
}

function coldSolanaMessage(matches, after) {
  return matches ? "The verified private Solana identity also matched."
    : after.solana ? "The offline private Solana identity did not match."
    : "The verified private Solana record was unavailable offline after the restart.";
}

async function verifyOutage(devices, env) {
    const { root, entry, open, requestCount } = env;
    const ready = await Promise.all(devices.map(walletIdentity));
    verifyEnrolledIdentities(ready);
    const passphrase = randomBytes(24).toString("base64url");
    const { recoveryFiles, oldFile } = await prepareRecoveryFiles(devices, root, passphrase);

    const served = requestCount();
    await Promise.all(devices.map(page => page.context().close()));
    const reopened = [];
    let coldIdentitiesMatch = true;
    for (const [index, before] of ready.entries()) {
      const context = await open(index, true);
      const page = context.pages()[0] ?? await context.newPage();
      await page.bringToFront();
      const cached = new URL(entry);
      cached.searchParams.set("session", "tor");
      cached.hash = before.id;
      await page.goto(cached.href);
      await button(page,"Return to offline wallet").click();
      await page.waitForURL(url => !url.searchParams.has("session"));
      await page.getByRole("heading", { name:"Zigs is locked",exact:true }).waitFor();
      assert.ok(await page.evaluate(() => !!navigator.serviceWorker.controller &&
        !navigator.onLine));
      await page.evaluate(() => { globalThis.__outageWrongPrf = true; });
      await button(page,"Unlock").click();
      await page.getByText("This passkey does not open the saved keys. Use the Zigs passkey.",
        {exact:true}).waitFor();
      assert.ok(await page.getByRole("heading",{name:"Zigs is locked",exact:true}).isVisible());
      await page.evaluate(() => { globalThis.__outageWrongPrf = false; });
      await button(page,"Unlock").click();
      await installWalletReadiness(page);
      await page.waitForFunction(() => globalThis.testOutageReadiness().zcash, null,
        {timeout:30_000});
      // The locally verified Solana record may arrive after the Zcash display.
      await page.waitForFunction(() => globalThis.testOutageReadiness().solana, null,
        {timeout:35_000}).catch(error => {
        if (error.name !== "TimeoutError") throw error;
      });
      assert.ok(await sealedWallet(page));
      assert.ok(await page.evaluate(() => !!globalThis.zigsFileSetup &&
        !globalThis.zigsPrivateSession));
      const after = await walletIdentity(page);
      const solanaMatches = coldSolanaMatches(before, after);
      coldIdentitiesMatch &&= solanaMatches;
      reopened.push(page);
      console.log((index === 0 ? "Desktop" : "Phone viewport") +
        " reopened offline in a new Chromium process and unlocked the same 2-of-2 Zcash wallet " +
          "and signing seat.");
      console.log(coldSolanaMessage(solanaMatches, after));
      if (!solanaMatches) {
        const diagnostics = await page.evaluate(async () => {
          const [{ state }, { mySeatSecrets }, { sol, solMode, solSetup, solError, solLoading },
            { groupRequest }] = await Promise.all([
            import("/app-state.js"), import("/app-keystore.js"), import("/app-sol.js"),
            import("/file-setup-store.js"),
          ]);
          const stored = await groupRequest(state.gid);
          const stage = solSetup()?.status;
          const solanaAssets = ["/sol/main.js", "/sol/view.js", "/sol/docs.js",
            "/sol/wasm/sol_wasm.js", "/sol/wasm/sol_wasm_bg.wasm"];
          const seatPda = seat => !!sol?.ctl?.docs?.soldone?.[seat]?.pda;
          const loadedSeats = () => !!sol?.ctl?.loaded?.soldone;
          return {
            localSolanaShare: mySeatSecrets(state.gid).some(([,seat]) => !!seat.sol?.keyPackage),
            cachedSolanaSeats: stored.docs.filter(({path}) => /\/soldone\/[12]$/.test(path)).length,
            solanaMode: solMode(),
            ready: stage === "ready",
            controller: !!sol,
            controllerSeatOne: seatPda(1),
            controllerSeatTwo: seatPda(2),
            signedRecordsLoaded: loadedSeats(),
            controllerError: !!solError,
            moduleLoadStarted: !!solLoading,
            visible: document.visibilityState === "visible",
            completedAssetReads: solanaAssets.filter(path => performance.getEntriesByName(location
              .origin + path).length > 0),
          };
        });
        console.log("Offline Solana diagnostics:", diagnostics);
      }
    }
    assert.equal(requestCount(),served,"Cold reopen made no app host requests.");
    assert.equal(env.getSockets(),0,"Cold reopen did not open a hosted relay WebSocket.");

    for (const [index, lost] of reopened.entries()) {
      await verifyStorageLoss({ index, lost, identity: ready[index],
        recoveryFile: recoveryFiles[index], oldFile, passphrase }, env);
    }
    return coldIdentitiesMatch;
  }

async function verifyStorageLoss({ index, lost, identity, recoveryFile, oldFile, passphrase },
  env) {
    const { entry, open, startHost, stopHost, requestCount } = env;
    const seat = index + 1;
    const cdp = await lost.context().newCDPSession(lost);
    await cdp.send("Storage.clearDataForOrigin",
      { origin: new URL(entry).origin, storageTypes:"all" });
    await lost.context().close();
    const empty = await open(index,true);
    const emptyPage = empty.pages()[0] ?? await empty.newPage();
    await assert.rejects(() => emptyPage.goto(entry, {timeout:12_000}),
      /ERR_INTERNET_DISCONNECTED|ERR_FAILED|ERR_CONNECTION_REFUSED/);
    await empty.close();
    console.log("Complete origin storage loss required reinstalling the app assets.");

    await startHost();
    const recovered = await open(index);
    const page = recovered.pages()[0] ?? await recovered.newPage();
    await page.goto(entry);
    await button(page,"Create a wallet").waitFor();
    await page.waitForFunction(() => !!navigator.serviceWorker.controller);
    await stopHost();
    await recovered.setOffline(true);
    const servedDuringRecovery = requestCount();
    async function reviewFile(path, pick) {
      const [choice] = await Promise.all([page.waitForEvent("filechooser"),pick.click()]);
      await choice.setFiles(path);
      const unlock = page.getByRole("dialog",{name:"Restore a backup",exact:true});
      await unlock.locator("#rs-pass").fill(passphrase);
      await unlock.getByRole("button",{name:"Review file",exact:true}).click();
      const review = page.getByRole("dialog",{name:"Review recovery file",exact:true});
      await review.waitFor();
      return review;
    }
    let pick = button(page, "Recover access");
    if (index === 1) {
      const legacy = await reviewFile(oldFile, pick);
      await legacy.getByRole("button",{name:"Restore access",exact:true}).click();
      await legacy.locator("#restore-error").getByText(/lacks the signed pairing history/).waitFor(
        );
      assert.ok(await page.evaluate(async gid =>
        !(await import("/file-setup-store.js")).knownFileWallet(gid) &&
        !(await import("/app-keystore.js")).mySeatSecrets(gid).length, identity.id));
      pick = legacy.getByRole("button",{name:"Choose another file",exact:true});
    }
    const review = await reviewFile(recoveryFile, pick);
    const reviewCopy = await review.innerText();
    assert.match(reviewCopy,new RegExp("Device " + seat + "[\\s\\S]*2 of 2 approvals"));
    assert.match(reviewCopy,/Zcash Mainnet.*Solana Mainnet/i);
    await review.getByRole("button",{name:"Restore access",exact:true}).click();
    await review.waitFor({state:"detached"});
    const paused = page.getByText("Wallet verified · Spending paused", { exact:true });
    await paused.waitFor({timeout:30_000});
    await page.getByText("Zcash Mainnet and Solana Mainnet",{exact:true}).waitFor({timeout:35_000});
    await installWalletReadiness(page);
    await page.waitForFunction(i => globalThis.testOutageReadiness(i).restoredSolana, seat,
      {timeout:35_000});
    assert.ok(JSON.stringify(await walletIdentity(page)) === JSON.stringify(identity));
    await button(page, "Protect this browser with a passkey").click();
    await button(page, "Protect this browser with a passkey").waitFor({state:"hidden"});
    assert.ok(await sealedWallet(page));
    const direct = new URL(entry);
    direct.searchParams.set("session", "tor");
    direct.hash = identity.id;
    await page.goto(direct.href);
    await page.getByRole("heading",{name:"Zigs is locked",exact:true}).waitFor();
    await button(page,"Unlock").click();
    await paused.waitFor({timeout:30_000});
    assert.ok(!new URL(page.url()).searchParams.has("session"));
    assert.ok(await page.evaluate(async ({ gid, seat }) => {
      const { fileRecoveryPaused, groupRequest,
        readyFileWallet } = await import("/file-setup-store.js");
      const reply = await groupRequest(gid, { op:"set", path:"groups/" + gid + "/verify/" + seat,
        data:{} });
      return fileRecoveryPaused(gid) && !readyFileWallet(gid) && !globalThis.zigsPrivateSession &&
        reply.code === "permission_denied";
    }, { gid:identity.id, seat }));
    assert.equal(requestCount(),servedDuringRecovery,"Offline recovery made no app host requests.");
    assert.equal(env.getSockets(),0);
    await recovered.close();
    console.log((index === 0 ? "Desktop" : "Phone viewport") +
      " verified the original identity and device after storage loss. Direct Tor entry stayed " +
        "paused.");
  }
