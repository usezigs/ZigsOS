import { spawn } from "node:child_process";
import { access, mkdtemp, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as pause } from "node:timers/promises";
import { fileURLToPath } from "node:url";

const defaultPort = 8858;
const root = new URL("../", import.meta.url);
const repoPath = name => fileURLToPath(new URL(name, root));
const wrangler = repoPath("cf/node_modules/wrangler/bin/wrangler.js");

async function loopbackPort(requested) {
  const server = createServer();
  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(requested, "127.0.0.1", resolve);
  });
  const { port } = server.address();
  await new Promise(resolve => server.close(resolve));
  return port;
}

export async function startHardwarePreview(requested = 0) {
  const port = await loopbackPort(requested).catch(() => {
    throw new Error(`The preview could not use loopback port ${requested}.`);
  });
  let inspector = await loopbackPort(0);
  while (inspector === port) inspector = await loopbackPort(0);
  await access(wrangler).catch(() => {
    throw new Error("Install the Worker dependencies with npm ci --prefix cf.");
  });
  const directory = await mkdtemp(join(tmpdir(), "zigs-hardware-preview-"));
  const config = join(directory, "wrangler.json");
  try {
    await writeFile(config, JSON.stringify({
      name: "zigs-hardware-browser",
      main: repoPath("cf/src/index.js"),
      compatibility_date: "2026-09-15",
      observability: { enabled: false },
      vars: {
        SOL: "1", SOL_MAINNET: "0", SOL_POOL_MAINNET: "0", NEAR_LIVE: "0", DEV_NO_AUTH: "1",
      },
      assets: { directory: repoPath("web"), binding: "ASSETS", run_worker_first: true },
      durable_objects: { bindings: [{ name: "STORE", class_name: "Store" }] },
      migrations: [{ tag: "v1", new_sqlite_classes: ["Store"] }],
    }));
  } catch (error) {
    await rm(directory, { recursive: true, force: true });
    throw error;
  }
  const worker = spawn(process.execPath, [wrangler, "dev", "--config", config, "--local",
    "--ip", "127.0.0.1", "--port", String(port), "--inspector-port", String(inspector),
    "--persist-to", join(directory, "state"), "--log-level", "error"], {
    cwd: directory, stdio: "ignore",
    env: { ...process.env, CLOUDFLARE_LOAD_DEV_VARS_FROM_DOT_ENV: "false",
      WRANGLER_SEND_METRICS: "false", WRANGLER_LOG_PATH: join(directory, "wrangler.log") },
  });
  const exited = new Promise(resolve => worker.once("close", resolve));
  worker.once("error", () => { /* The close event also follows a failed spawn. */ });
  return {
    origin: "http://localhost:" + port, worker, exited,
    async close() {
      if (worker.exitCode === null && worker.signalCode === null) worker.kill("SIGTERM");
      if (await Promise.race([exited, pause(3000, "timeout", { ref: false })]) === "timeout") {
        worker.kill("SIGKILL");
        await exited;
      }
      await rm(directory, { recursive: true, force: true });
    },
  };
}

export async function waitForHardwarePreview({ origin, worker }) {
  for (let count = 0; count < 60; count++) {
    if (!worker.pid || worker.exitCode !== null || worker.signalCode !== null) {
      throw new Error("The isolated preview Worker stopped.");
    }
    try {
      if ((await fetch(origin, { signal: AbortSignal.timeout(600) })).ok) return;
    } catch { /* Wait for the loopback Worker to listen. */ }
    await pause(250);
  }
  throw new Error("The isolated preview Worker did not become ready.");
}

async function serve(port) {
  await access(repoPath("web/openglass-dist/app.js")).catch(() => {
    throw new Error("Build the wallet interface with npm run build --prefix web.");
  });
  const runtime = await startHardwarePreview(port);
  const interrupted = Promise.withResolvers();
  const stop = () => {
    interrupted.resolve(false);
  };
  process.once("SIGINT", stop);
  process.once("SIGTERM", stop);
  try {
    const ready = await Promise.race([
      waitForHardwarePreview(runtime).then(() => true), interrupted.promise,
    ]);
    if (!ready) return;
    console.log(runtime.origin + "/?hardware=1");
    const unexpectedExit = await Promise.race([
      runtime.exited.then(() => true), interrupted.promise,
    ]);
    if (unexpectedExit) throw new Error("The isolated preview Worker stopped.");
  } finally {
    process.off("SIGINT", stop);
    process.off("SIGTERM", stop);
    await runtime.close();
  }
}

if (import.meta.main) {
  const port = Number(process.argv[2] ?? defaultPort);
  if (process.argv.length > 3 || !Number.isInteger(port) || port < 1024 || port > 65535) {
    console.error("Usage: node scripts/hardware-preview.mjs [port from 1024 to 65535]");
    process.exitCode = 1;
  } else {
    try {
      await serve(port);
    } catch (error) {
      console.error(error.code ? "Could not start the isolated hardware preview." : error.message);
      process.exitCode = 1;
    }
  }
}
