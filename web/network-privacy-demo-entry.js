// Never start wallet modules from a stored preference, query string, or an absent gateway.
import { chooseConnection } from "./connection-picker.js";
const { torWallet, torGateway } = document.documentElement.dataset;
if (location.pathname === "/tor-wallet") {
  if (torWallet !== "active") throw new Error("Tor wallet configuration unavailable");
  await (await import("./tor-wallet-session.js")).startTorWallet(torGateway);
} else await chooseConnection(torGateway);
if (document.documentElement.dataset.walletRelay === "1") await import("./shim.js");
await import("./app.js");
