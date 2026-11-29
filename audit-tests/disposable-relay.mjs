// Copy source and pure model modules; never load repository dev.vars or existing relay state.
import { spawn } from "node:child_process";
import { cp, mkdtemp, mkdir, readdir, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:net";
import { tmpdir, homedir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { setTimeout as pause } from "node:timers/promises";

const root = fileURLToPath(new URL("../", import.meta.url));
async function freePort() {
  const server = createServer();
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  const port = server.address().port;
  await new Promise(resolve => server.close(resolve));
  return port;
}
export async function disposableRelay() {
  const folder = await mkdtemp(join(tmpdir(), "relay-security-"));
  await cp(join(root, "cf/src"), join(folder, "cf/src"), { recursive: true });
  await mkdir(join(folder, "web"));
  for (const name of await readdir(join(root, "web"))) if (name.endsWith(".js")) {
    await cp(join(root, "web", name), join(folder, "web", name));
  }
  await cp(join(root, "web/sol"), join(folder, "web/sol"), { recursive: true,
    filter: source => !/\/(wasm|prover)(\/|$)/.test(source) });
  await writeFile(join(folder, "web/index.html"), "<!doctype html><title>Disposable relay</title>");
  await writeFile(join(folder, "wrangler.json"), JSON.stringify({ name: "disposable-relay-security",
    main: "cf/src/index.js", compatibility_date: "2026-09-15", observability: { enabled: false },
    vars: { DEV_NO_AUTH: "1", SOL: "0", SOL_MAINNET: "0", SOL_POOL_MAINNET: "0", NEAR_LIVE: "0",
      TOR_DEVNET_WALLET: "1", PLANS_TEST_NETWORK: "devnet" },
    assets: { directory: "web", binding: "ASSETS", run_worker_first: true },
    durable_objects: { bindings: [{ name: "STORE", class_name: "Store" },
      { name: "DEVNET_WALLET_PLANS", class_name: "WalletPlans" }] },
    migrations: [{ tag: "v1", new_sqlite_classes: ["Store", "WalletPlans"] }],
  }));
  const port = await freePort(), inspector = await freePort();
  const env = Object.fromEntries(["PATH", "LANG", "LC_ALL", "TMPDIR"].filter(k => process.env[k]).map(k => [k, process.env[k]]));
  Object.assign(env, { WRANGLER_SEND_METRICS: "false", WRANGLER_LOG_PATH: join(folder, "worker.log") });
  const child = spawn(process.execPath, [join(root, "cf/node_modules/wrangler/bin/wrangler.js"), "dev",
    "--config", "wrangler.json", "--local", "--ip", "127.0.0.1", "--port", String(port),
    "--inspector-port", String(inspector), "--persist-to", "state", "--log-level", "error"],
  { cwd: folder, env, stdio: ["ignore", "pipe", "pipe"] });
  let output = "";
  for (const stream of [child.stdout, child.stderr]) stream.on("data", chunk => {
    output = (output + chunk.toString().replaceAll(homedir(), "<home>")
      .replace(/data:text\/javascript[^\s]+/g, "<module>")).slice(-4000);
  });
  child.on("error", () => {});
  const stop = async () => {
    child.kill("SIGTERM");
    for (let i = 0; i < 30 && child.exitCode === null; i++) await pause(100);
    if (child.exitCode === null) child.kill("SIGKILL");
    await rm(folder, { recursive: true, force: true });
  };
  const origin = `http://127.0.0.1:${port}`;
  for (let i = 0; i < 100 && child.exitCode === null; i++) {
    try {
      if ((await fetch(origin, { signal: AbortSignal.timeout(800) })).ok) return { origin, stop };
    } catch { /* local startup */ }
    await pause(200);
  }
  await stop();
  throw new Error("Disposable Worker failed to start: " + output);
}
