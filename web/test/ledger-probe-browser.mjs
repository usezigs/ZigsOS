import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";

const origin = "http://127.0.0.1:8809";
const root = new URL("../", import.meta.url);
const dir = "dev/hardware";
const executablePath = process.env.CHROME_EXECUTABLE;
const browser = await chromium.launch({ executablePath, headless: true });
const requests = [];

function installFixture(createDevice, protocol = 7) {
  const commands = [];

  async function prepare(request) {
    const key = await crypto.subtle.generateKey("Ed25519", true, ["sign", "verify"]);
    const identity = new Uint8Array(await crypto.subtle.exportKey("raw", key.publicKey));
    const keys = new Uint8Array(96);
    keys.set(identity);
    keys.fill(2, 32, 64);
    keys.fill(3, 64);
    const domain = new TextEncoder().encode("Zigs_HardwarePair_v1\0");
    const transcript = Uint8Array.of(...domain, ...request, ...keys);
    return { keys, transcript, signingKey: key.privateKey };
  }

  function sendReply(device, command, body) {
    let offset = 0;
    let sequence = 0;
    while (offset < body.length) {
      const first = sequence === 0;
      const frame = new Uint8Array(64);
      frame.set(command.subarray(0, 3));
      const header = new DataView(frame.buffer);
      header.setUint16(3, sequence);
      if (first) header.setUint16(5, body.length);
      const start = first ? 7 : 5;
      const part = body.subarray(offset, offset + 64 - start);
      frame.set(part, start);
      device.dispatchEvent(Object.assign(new Event("inputreport"), { data: header, reportId: 0 }));
      sequence += 1;
      offset += part.length;
    }
  }


  const device = createDevice(commands, prepare, sendReply, protocol);
  const hid = new EventTarget();
  hid.requestDevice = async () => [device];
  Object.defineProperty(navigator, "hid", { value: hid, configurable: true });
  Object.assign(window, {
    probeCommands: commands,
    unplugProbe: () => hid.dispatchEvent(Object.assign(new Event("disconnect"), { device })),
  });
}

function createDevice(commands, prepare, sendReply, protocol) {
  class Device extends EventTarget {
    vendorId = 0x2c97;
    opened = false;
    #pending;
    #batch;
    #paired;
    #rosterPrefix;
    #rosterHash;

    async open() { this.opened = true; }
    async close() { this.opened = false; }

    async #pair(instruction, payload) {
      if (instruction === 0x10) {
        this.#pending = await prepare(payload);
        return Uint8Array.of(...this.#pending.keys, 0x90, 0);
      }
      const pending = this.#pending;
      this.#pending = undefined;
      const hash = new Uint8Array(await crypto.subtle.digest("SHA-256", pending.transcript));
      if (!hash.every((byte, i) => payload[i] === byte)) return Uint8Array.of(0x6a, 0x80);
      const signature = new Uint8Array(
        await crypto.subtle.sign("Ed25519", pending.signingKey, pending.transcript),
      );
      this.#paired = pending.signingKey;
      return Uint8Array.of(...signature, 0x90, 0);
    }

    async #roster(instruction, payload) {
      if (instruction === 0x20 && payload.length === 224) {
        this.#rosterPrefix = payload.slice();
        return Uint8Array.of(0x90, 0);
      }
      if (instruction === 0x21) return this.#approveRoster(payload);
      if (instruction === 0x22 && this.#rosterHash && payload.length === 192) {
        return Uint8Array.of(...this.#rosterHash, 0x90, 0);
      }
      return Uint8Array.of(0x69, 0x82);
    }

    async #approveRoster(payload) {
      if (!this.#paired || !this.#rosterPrefix) return Uint8Array.of(0x69, 0x82);
      const roster = Uint8Array.of(...this.#rosterPrefix, ...payload);
      this.#rosterHash = new Uint8Array(await crypto.subtle.digest("SHA-256", roster));
      const domain = new TextEncoder().encode("Zigs_HardwareRosterConsent_v1\0");
      const message = Uint8Array.of(...domain, ...this.#rosterHash, 3);
      const signature = await crypto.subtle.sign("Ed25519", this.#paired, message);
      return Uint8Array.of(...new Uint8Array(signature), 0x90, 0);
    }

    #command(frame) {
      const header = new DataView(frame.buffer, frame.byteOffset, frame.byteLength);
      const first = header.getUint16(3) === 0;
      if (first) this.#batch = { bytes: new Uint8Array(header.getUint16(5)), count: 0 };
      const batch = this.#batch;
      const start = first ? 7 : 5;
      const addition = frame.subarray(start, start + batch.bytes.length - batch.count);
      batch.bytes.set(addition, batch.count);
      batch.count += addition.length;
      return batch.count === batch.bytes.length ? batch.bytes : undefined;
    }

    async sendReport(_, frame) {
      const command = this.#command(frame);
      if (!command) return;
      const instruction = command[1];
      commands.push(instruction);
      const payload = command.subarray(5);
      if (instruction === 0x10 || instruction === 0x11) {
        sendReply(this, frame, await this.#pair(instruction, payload));
        return;
      }
      if (instruction >= 0x20 && instruction <= 0x22) {
        sendReply(this, frame, await this.#roster(instruction, payload));
        return;
      }
      this.#pending = undefined;
      await this.#sendProbe(frame, instruction, payload);
    }

    async #sendProbe(frame, instruction, payload) {
      const data = {
        1: [0x5a, 0x49, 0x47, 0x53, 1, protocol, 0, protocol + 1, 0, 1, 0, 0],
        2: [1, 1, 1, 1],
        3: [0, 0, 0, 0, 0, 0, 0, 1],
        5: [1, 0],
        0x2f: [0],
        0x30: [...new Uint8Array(32).fill(0x2f), 0, 0, 0, 0, 0, 0, 0, payload[0],
          payload[0] === 1 ? 2 : 3],
      }[instruction];
      const status = [4, 0x23].includes(instruction) ? [0x69, 0x85] : [0x90, 0];
      if (instruction === 2) await new Promise(resolve => setTimeout(resolve, 150));
      sendReply(this, frame, Uint8Array.of(...(data ?? []), ...status));
    }
  }

  return new Device();
}

async function routeProbe(route) {
  const url = new URL(route.request().url());
  if (url.origin !== origin || url.pathname.includes("..")) return route.abort();
  const type = {
    js: "text/javascript",
    html: "text/html",
    css: "text/css",
    png: "image/png",
    woff2: "font/woff2",
    wasm: "application/wasm",
  }[url.pathname.split(".").at(-1)];
  if (!type) return route.abort();
  requests.push(url.pathname);
  const bytes = await readFile(fileURLToPath(new URL("." + url.pathname, root)));
  return route.fulfill({ contentType: type, body: bytes });
}

async function exercise(page, screenshot) {
  await page.addInitScript({ content: `(${installFixture})(${createDevice})` });
  await page.route("**/*", routeProbe);
  await page.goto(origin + "/" + dir + "/index.html");
  await page.getByRole("button", { name: "Connect Ledger" }).focus();
  await page.keyboard.press("Enter");
  await page.getByRole("status").getByText("Zigs Test 0.8.0 responding over USB.").waitFor();
  assert.equal(await page.evaluate(() => document.activeElement.id), "probe-vectors");

  await page.keyboard.press("Enter");
  await page.getByRole("status").getByText("Confirm Run test on the Ledger.").waitFor();
  await page.locator("#probe-ed25519").getByText("Passed").waitFor();
  await page.getByRole("button", { name: "Run receiving checks" }).click();
  await page.locator("#probe-frost-zcash").getByText("Passed").waitFor();
  await page.locator("#probe-frost-solana").getByText("Failed").waitFor();
  await page.getByRole("button", { name: "Read counter" }).click();
  await page.locator("#probe-counter").getByText("1", { exact: true }).waitFor();
  await page.getByRole("button", { name: "Write test record" }).click();
  await page.getByRole("alert").getByText("The test was cancelled on the Ledger.").waitFor();
  await page.getByRole("button", { name: "Start pairing check" }).click();
  const code = page.getByLabel("Pairing code");
  await code.waitFor();
  assert.match(await code.textContent(), /^([0-9A-F]{4} ){7}[0-9A-F]{4}$/);
  if (screenshot) await page.screenshot({ path: screenshot, fullPage: true });

  await page.getByRole("button", { name: "Review on Ledger" }).click();
  await page.getByText("The Ledger proved control of the test identity.").waitFor();
  const rosterCode = page.getByLabel("Roster code");
  await rosterCode.waitFor();
  assert.match(await rosterCode.textContent(), /^([0-9A-F]{4} ){7}[0-9A-F]{4}$/);
  await page.getByRole("button", { name: "Review test roster" }).click();
  await page.getByText("The Ledger verified all three test roster signatures.").waitFor();
  await page.getByRole("button", { name: "Run test key exchange" }).click();
  await page.locator("#probe-exchange-zcash").getByText("Failed").waitFor();
  await page.getByRole("alert").getByText("The test was cancelled on the Ledger.").waitFor();
  assert.equal(await page.locator("#probe-exchange-solana").textContent(), "Not run");
  await page.getByText("Test setup stopped. Start a new pairing check to try again.").waitFor();
  assert.equal(await page.getByRole("button", { name: "Save disposable test keys" }).count(), 0);
  const phases = await page.evaluate(() => window.probeCommands);
  assert.deepEqual(phases, [1, 2, 5, 3, 4, 16, 17, 32, 33, 34, 35, 1]);
  await page.getByRole("button", { name: "Read saved test wallet" }).click();
  await page.getByText("No test wallet saved.", { exact: true }).waitFor();
  assert.equal(await page.evaluate(() =>
    document.documentElement.scrollWidth <= document.documentElement.clientWidth), true);

  await page.evaluate(() => window.unplugProbe());
  await page.getByRole("status").getByText("No device connected.").waitFor();
  await page.getByRole("alert").getByText("The Ledger disconnected.").waitFor();
  assert.equal(await page.locator("#probe-pallas").textContent(), "Not run");
  assert.ok(requests.some(url => url.endsWith("/hardware/ledger-hid.js")));
}

async function exerciseSigningJournal(page) {
  await page.addInitScript({ content: `(${installFixture})(${createDevice}, 8)` });
  await page.route("**/*", routeProbe);
  await page.goto(origin + "/" + dir + "/index.html");
  await page.getByRole("button", { name: "Connect Ledger" }).click();
  await page.getByRole("status").getByText("Zigs Test 0.9.0 responding over USB.").waitFor();
  await page.getByRole("heading", { name: "Saved signer check" }).waitFor();
  assert.equal(await page.getByRole("button", { name: "Verify signing pairs" }).count(), 0);
  assert.equal(await page.getByRole("button", { name: "Run receiving checks" }).count(), 0);
  await page.getByRole("button", { name: "Read signing journals" }).click();
  await page.getByText("Attempt 1 consumed", { exact: true }).waitFor();
  await page.getByText("Attempt 2 abandoned", { exact: true }).waitFor();
  assert.deepEqual(await page.evaluate(() => window.probeCommands), [1, 0x30, 0x30]);
  assert.equal(await page.evaluate(() =>
    document.documentElement.scrollWidth <= document.documentElement.clientWidth), true);
}

try {
  const screens = [
    { width: 320, height: 568, colorScheme: "dark" },
    { width: 1024, height: 768, colorScheme: "light" },
  ];
  for (const { width, height, colorScheme } of screens) {
    const page = await browser.newPage({
      viewport: { width, height }, colorScheme, reducedMotion: "reduce",
    });
    const output = process.env.ZIGS_LEDGER_SCREENSHOT_DIR;
    await exercise(page, output && output + "/ledger-probe-" + colorScheme + ".png");
    await page.close();
  }
  const journal = await browser.newPage({ viewport: { width: 320, height: 568 } });
  await exerciseSigningJournal(journal);
  await journal.close();
  process.stdout.write("Ledger probe and signing journals passed browser checks.\n");
} finally {
  await browser.close();
}
