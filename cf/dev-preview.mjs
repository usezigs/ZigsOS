// Local wallet preview. Fail before starting Wrangler if the Helius settings are missing.
import { readFileSync } from "node:fs";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { resolve } from "node:path";
import { parseArgs, parseEnv } from "node:util";

const root = fileURLToPath(new URL(".", import.meta.url));
const { values } = parseArgs({
  options: {
    "credentials-file": { type: "string" },
    port: { type: "string", default: "8787" },
    plans: { type: "boolean", default: false },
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
const missing = ["devnet", "mainnet"].map(network => [network, "HELIUS_" + network.toUpperCase() + "_URL"])
  .filter(([network, key]) => !hasKey(env[key], network)).map(([, key]) => key);
if (missing.length) {
  console.error("A keyed Helius RPC URL is required for: " + missing.join(", "));
  process.exit(1);
}

const wrangler = fileURLToPath(new URL("./node_modules/wrangler/bin/wrangler.js", import.meta.url));
const args = ["--", wrangler, "dev", "--env=", "--local", "--ip", "127.0.0.1",
  "--port", values.port, "--env-file", envFile, "--var", "SOL:1", "--var", "SOL_MAINNET:1",
  "--var", "SOL_POOL_MAINNET:1", "--var", "DEV_NO_AUTH:1", "--var", "NEAR_LIVE:0"];
if (values.plans) args.push("--var", "PLANS_ENABLED:1", "--var", "BUSINESS_FEATURES_READY:0");
const child = spawn(process.execPath, args, {
  cwd: root, stdio: "inherit", env: { ...process.env, WRANGLER_SEND_METRICS: "false" },
});
child.on("error", () => { console.error("Could not start the local wallet preview."); process.exitCode = 1; });
child.on("exit", (code, signal) => { process.exitCode = code ?? (signal ? 1 : 0); });
process.on("SIGINT", () => child.kill("SIGINT"));
process.on("SIGTERM", () => child.kill("SIGTERM"));
