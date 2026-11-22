// Never start wallet modules from a stored preference, query string, or an absent gateway.
import { chooseConnection } from "./connection-picker.js";
const { torWallet, torGateway } = document.documentElement.dataset;
const files = /^\/openglass-dist\/file-setup(?:\.html)?$/.test(location.pathname);
async function loadWallet() {
  if (files || document.documentElement.dataset.walletRelay === "1") await import("./shim.js");
  await import("./app.js");
}
if (files) {
  const { startFileSetup } = await import("./file-setup-session.js");
  await startFileSetup();
  await loadWallet();
} else if (location.pathname === "/tor-wallet") {
  if (torWallet !== "active") throw new Error("Tor wallet configuration unavailable");
  await (await import("./tor-wallet-session.js")).startTorWallet(torGateway);
  await loadWallet();
} else await chooseConnection(torGateway, loadWallet);
