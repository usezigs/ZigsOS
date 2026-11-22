// Never start wallet modules from a stored preference, query string, or an absent gateway.
import { chooseConnection } from "./connection-picker.js";
await chooseConnection(document.documentElement.dataset.torGateway);
if (document.documentElement.dataset.walletRelay === "1") await import("./shim.js");
await import("./app.js");
