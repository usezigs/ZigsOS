// Local wallet preview. Fail before starting Wrangler if the Helius settings are missing.
import { randomBytes } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import http from "node:http";
import net from "node:net";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { resolve } from "node:path";
import { parseArgs, parseEnv } from "node:util";

const root = fileURLToPath(new URL(".", import.meta.url));
const { values } = parseArgs({
  options: {
    "credentials-file": { type: "string" },
    port: { type: "string", default: "8787" },
    plans: { type: "boolean" }, // Keep accepting the previous opt-in flag.
    "no-plans": { type: "boolean", default: false },
    "no-cards": { type: "boolean", default: false },
    "no-near-live": { type: "boolean", default: false },
  },
});
const envFile = resolve(root, values["credentials-file"] ?? ".dev.vars");

function hasKey(value, network) {
  try {
    const url = new URL(value);
    const key = url.searchParams.get("api-key");
    return url.protocol === "https:" && url.hostname === network + ".helius-rpc.com"
      && !!key?.trim() && !/^<|^(?:your|replace|example|changeme)/i.test(key);
  } catch {
    return false;
  }
}

let env;
try {
  env = parseEnv(readFileSync(envFile, "utf8"));
} catch {
  console.error("Configure the ignored cf/.dev.vars file before starting the wallet preview.");
  process.exit(1);
}
const missing = ["devnet", "mainnet"]
  .map(network => [network, "HELIUS_" + network.toUpperCase() + "_URL"])
  .filter(([network, key]) => !hasKey(env[key], network)).map(([, key]) => key);
if (missing.length) {
  console.error("A keyed Helius RPC URL is required for: " + missing.join(", "));
  process.exit(1);
}

const wrangler = fileURLToPath(new URL("./node_modules/wrangler/bin/wrangler.js", import.meta.url));
const cardsRoot = resolve(root, "../cf-cards");
const cardsWrangler = resolve(cardsRoot, "node_modules/wrangler/bin/wrangler.js");
const basePort = Number(values.port);
const withCards = !values["no-cards"] && Number.isInteger(basePort) && existsSync(cardsWrangler);

function spawnWrangler(bin, args, cwd) {
  // Both workers start together, so let the OS assign distinct debugger ports.
  const inspector = withCards ? ["--inspector-port", "0"] : [];
  return spawn(process.execPath, ["--", bin, ...args, ...inspector,
    "--show-interactive-dev-session=false"], {
    cwd, stdio: "inherit", env: { ...process.env, WRANGLER_SEND_METRICS: "false" },
  });
}

const nearLive = !values["no-near-live"] && Boolean(env.NEAR_API_KEY?.trim());

function appArgs(port) {
  return ["dev", "--env=", "--local", "--ip", "127.0.0.1", "--port", String(port),
    "--env-file", envFile, "--var", "SOL:1", "--var", "SOL_MAINNET:1", "--var", "SOL_POOL_MAINNET:1",
    "--var", "DEV_NO_AUTH:1", "--var", nearLive ? "NEAR_LIVE:1" : "NEAR_LIVE:0",
    "--var", values["no-plans"] ? "PLANS_ENABLED:0" : "PLANS_ENABLED:1",
    "--var", "BUSINESS_FEATURES_READY:0"];
}

function loadCardsSecrets() {
  const file = resolve(cardsRoot, ".dev.vars");
  let existing = {};
  try { existing = parseEnv(readFileSync(file, "utf8")); } catch {}
  const storageKey = existing.CARDS_STORAGE_KEY?.trim() || randomBytes(32).toString("base64");
  const sessionSecret = existing.CARDS_SESSION_SECRET?.trim()
    || randomBytes(32).toString("base64");
  if (!existing.CARDS_STORAGE_KEY?.trim() || !existing.CARDS_SESSION_SECRET?.trim()) {
    const lines = [
      ...Object.entries(existing)
        .filter(([k]) => k !== "CARDS_STORAGE_KEY" && k !== "CARDS_SESSION_SECRET")
        .map(([k, v]) => `${k}=${v}`),
      `CARDS_STORAGE_KEY=${storageKey}`,
      `CARDS_SESSION_SECRET=${sessionSecret}`,
    ];
    writeFileSync(file, lines.join("\n") + "\n", { mode: 0o600 });
  }
  return { storageKey, sessionSecret };
}

function cardsArgs(port, origin) {
  const { storageKey, sessionSecret } = loadCardsSecrets();
  return ["dev", "--local", "--ip", "127.0.0.1", "--port", String(port),
    "--var", "CARDS_ENABLED:1", "--var", `CARDS_APP_ORIGIN:${origin}`,
    "--var", `CARDS_STORAGE_KEY:${storageKey}`,
    "--var", `CARDS_SESSION_SECRET:${sessionSecret}`,
    "--var", `HELIUS_MAINNET_URL:${env.HELIUS_MAINNET_URL}`];
}

function forwardUpgrade(appPort, req, socket, head) {
  const target = net.connect(appPort, "127.0.0.1", () => {
    let raw = `${req.method} ${req.url} HTTP/${req.httpVersion}\r\n`;
    for (let i = 0; i < req.rawHeaders.length; i += 2) {
      const k = req.rawHeaders[i];
      const v = k.toLowerCase() === "host" ? `127.0.0.1:${appPort}` : req.rawHeaders[i + 1];
      raw += `${k}: ${v}\r\n`;
    }
    target.write(raw + "\r\n");
    if (head.length) target.write(head);
    target.pipe(socket);
    socket.pipe(target);
  });
  target.on("error", () => socket.destroy());
}

function rewriteHeaders(headers, port, appPort) {
  const out = { ...headers };
  if (typeof out["content-security-policy"] === "string") {
    out["content-security-policy"] = out["content-security-policy"]
      .replaceAll("ws://app.zigs.app", `ws://127.0.0.1:${port}`)
      .replaceAll(`ws://127.0.0.1:${appPort}`, `ws://127.0.0.1:${port}`)
      .replaceAll(`http://127.0.0.1:${appPort}`, `http://127.0.0.1:${port}`);
  }
  return out;
}

function startProxy(port, appPort, cardsPort) {
  const server = http.createServer((req, res) => {
    const isCards = !!req.url?.startsWith("/api/cards/");
    const targetPort = isCards ? cardsPort : appPort;
    const headers = { ...req.headers, host: `127.0.0.1:${isCards ? port : targetPort}` };
    const up = http.request(
      { host: "127.0.0.1", port: targetPort, path: req.url, method: req.method, headers },
      (upRes) => {
        res.writeHead(upRes.statusCode ?? 502, rewriteHeaders(upRes.headers, port, appPort));
        upRes.pipe(res);
      },
    );
    up.on("error", () => { res.writeHead(502); res.end("Local preview starting..."); });
    req.pipe(up);
  });
  server.on("upgrade", (req, socket, head) => forwardUpgrade(appPort, req, socket, head));
  server.listen(port, "127.0.0.1", () => {
    console.log(`Local Zigs preview (app + live Cards) ready on http://127.0.0.1:${port}`);
  });
  return server;
}

if (!withCards) {
  if (!values["no-cards"] && !existsSync(cardsWrangler)) {
    console.log("Tip: run 'npm ci --prefix cf-cards --no-audit --no-fund' to include live Cards.");
  }
  const child = spawnWrangler(wrangler, appArgs(values.port), root);
  child.on("error", () => { console.error("Could not start the local wallet preview."); process.exitCode = 1; });
  child.on("exit", (code, signal) => { process.exitCode = code ?? (signal ? 1 : 0); });
  process.on("SIGINT", () => child.kill("SIGINT"));
  process.on("SIGTERM", () => child.kill("SIGTERM"));
} else {
  const appPort = basePort + 1;
  const cardsPort = basePort + 2;
  const origin = `http://127.0.0.1:${basePort}`;
  const children = [
    spawnWrangler(wrangler, appArgs(appPort), root),
    spawnWrangler(cardsWrangler, cardsArgs(cardsPort, origin), cardsRoot),
  ];
  const proxy = startProxy(basePort, appPort, cardsPort);
  const stop = (sig) => { proxy.close(); for (const c of children) c.kill(sig); };
  for (const c of children) {
    c.on("exit", (code, signal) => {
      stop("SIGTERM");
      process.exitCode = code ?? (signal ? 1 : 0);
    });
  }
  process.on("SIGINT", () => stop("SIGINT"));
  process.on("SIGTERM", () => stop("SIGTERM"));
}
