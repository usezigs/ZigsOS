import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { createServer } from "node:http";
import { setTimeout as delay } from "node:timers/promises";

const port = 18829;
const runner = "app.zigs.android.test/androidx.test.runner.AndroidJUnitRunner";
const testClass = "app.zigs.android.TorBrowserInteropTest";

function emulatorAdb() {
  const serial = process.env.ANDROID_SERIAL;
  assert.ok(/^emulator-[0-9]+$/.test(serial || ""),
    "Select an Android emulator with ANDROID_SERIAL");
  const adb = (...args) => execFileSync("adb", ["-s", serial, ...args], { encoding: "utf8" });
  assert.equal(adb("shell", "getprop", "ro.kernel.qemu").trim(), "1");
  const forwards = adb("reverse", "--list").split(/\r?\n/);
  assert.ok(!forwards.some(line => line.split(/\s+/).includes("tcp:" + port)),
    "The emulator already uses the fixture port");
  return { serial, adb };
}

async function bodyOf(request) {
  const chunks = [];
  let length = 0;
  for await (const chunk of request) {
    length += chunk.length;
    assert.ok(length <= 300000, "The fixture request is too large");
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

function reply(response, data) {
  response.writeHead(200, { "content-type": "application/json" });
  response.end(JSON.stringify(data));
}

async function relayToWorker(worker, origin, request, response) {
  const { authorization, "x-zigs-wallet": wallet } = request.headers;
  assert.equal(wallet, "1");
  const method = request.method;
  const relayed = await worker.dispatchFetch(origin + request.url, {
    method, headers: { authorization, "x-zigs-wallet": wallet },
    body: method === "POST" ? await bodyOf(request) : undefined,
  });
  response.writeHead(relayed.status, { "content-type": "application/json" });
  response.end(Buffer.from(await relayed.arrayBuffer()));
}

function fixtureHandler({ worker, origin, password, invite }, state) {
  const group = new URL(invite).hash.slice(1).split(".")[0];
  assert.match(group, /^[a-f0-9]{20}$/);
  const groupPath = "/api/tor-wallet/group/" + group;
  const forward = (request, response) => relayToWorker(worker, origin, request, response);
  const routes = new Map([
    ["GET /fixture", (_, response) => reply(response, { invite, password })],
    ["GET /safety", (_, response) => reply(response, { approved: state.approved })],
    ["POST /safety", async (request, response) => {
      state.number = JSON.parse((await bodyOf(request)).toString()).number;
      assert.match(state.number || "", /^[0-9]{30}$/);
      reply(response, {});
    }],
    ["POST /result", async (request, response) => {
      assert.ok(state.approved);
      state.result = JSON.parse((await bodyOf(request)).toString());
      reply(response, {});
    }],
    ["GET /api/tor-wallet/ready", forward],
    [`GET ${groupPath}`, forward],
    [`POST ${groupPath}`, forward],
  ]);
  return async (request, response) => {
    const handle = routes.get(request.method + " " + request.url);
    if (handle) return handle(request, response);
    response.writeHead(404);
    response.end();
  };
}

export async function startAndroidMainnetPeer(options) {
  const { serial, adb } = emulatorAdb();
  const state = {};
  const handle = fixtureHandler(options, state);
  const server = createServer((request, response) => {
    handle(request, response).catch(() => {
      state.failed = true;
      response.writeHead(500);
      response.end();
    });
  });
  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  let reversed = false, test = null;
  let output = "";
  const stop = async () => {
    if (test && test.exitCode === null) {
      try { adb("shell", "am", "force-stop", "app.zigs.android.test"); }
      catch { /* test already exited */ }
      test.kill();
    }
    try {
      if (reversed) adb("reverse", "--remove", "tcp:" + port);
    } finally {
      server.closeAllConnections();
      await new Promise(resolve => server.close(resolve));
    }
  };
  try {
    adb("reverse", "tcp:" + port, "tcp:" + server.address().port);
    reversed = true;
    test = spawn("adb", ["-s", serial, "shell", "am", "instrument", "-w",
      "-e", "class", testClass, "-e", "torBrowserFixture", "1", runner]);
    const capture = chunk => { output = (output + chunk.toString()).slice(-18000); };
    test.stdout.on("data", capture);
    test.stderr.on("data", capture);
    test.on("error", () => { state.failed = true; });
  } catch (error) {
    await stop();
    throw error;
  }
  const wait = async (value, label) => {
    const end = Date.now() + 105000;
    while (!value()) {
      assert.ok(!state.failed, "The Android setup fixture rejected a request");
      assert.equal(test.exitCode, null, "Android ended before " + label);
      assert.ok(Date.now() < end, "Android timed out waiting for " + label);
      await delay(150);
    }
    return value();
  };
  return {
    safetyNumber: () => wait(() => state.number, "the safety number"),
    approveSafety(number) {
      assert.equal(number, state.number);
      state.approved = true;
    },
    async result() {
      const result = await wait(() => state.result, "verified mainnet signing shares");
      const deadline = Date.now() + 10000;
      while (test.exitCode === null && Date.now() < deadline) await delay(100);
      assert.equal(test.exitCode, 0, "Android instrumentation did not exit successfully");
      assert.ok(/^OK \(1 test\)/m.test(output), "Expected one successful Android test");
      return result;
    },
    stop,
  };
}
