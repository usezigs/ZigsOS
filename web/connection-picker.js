import { reachableReaderOrigin, takeBusinessReader } from "./tor-business-read.js";
import { connectionJourney, connectionOption } from "./connection-journey.js";
import { publicSolAddress } from "./recipients.js";
import { PUBLIC_TEST_ACCOUNT, validGateway } from "./tor-transport.js";

const id = "connection-choice-title";
const make = (tag, text, attrs = {}) => Object.assign(document.createElement(tag), { textContent: text, ...attrs });
const button = (label, action, primary = false) => make("button", label,
  { type: "button", className: primary ? "btn primary" : "btn", onclick: action });

export function chooseConnection(gateway, loadWallet) {
  return new Promise((openWallet) => {
    const dialog = make("dialog", "", { className: "dialog connection-picker" });
    dialog.setAttribute("aria-labelledby", id);
    const title = make("h2", "", { id, tabIndex: -1 });
    const detail = make("p", "");
    const status = make("p", "", { className: "small muted" });
    status.setAttribute("role", "status");
    const actions = make("div", "", { className: "dialog-actions" });
    const heading = make("header", "", { className: "tor-reader-heading" });
    heading.append(title);
    dialog.append(heading, detail, status, actions);
    document.body.append(dialog);
    let frame, port, deadline, authorize = takeBusinessReader();
    function stop() {
      clearTimeout(deadline);
      if (port) { port.postMessage({ action: "close" }); port.onmessage = null; port.close(); port = null; }
      frame?.remove(); frame = null;
    }
    function screen(name, description, note, ...controls) {
      dialog.dataset.screen = "";
      dialog.querySelector(".connection-journey")?.remove();
      title.textContent = name; detail.textContent = description; status.textContent = note;
      dialog.querySelector(".tor-account-field")?.remove();
      actions.replaceChildren(...controls); title.focus();
    }
    function pick() {
      stop();
      screen("Choose your connection", "Signing keys stay on your device with either connection.", "",
        connectionOption("Private via Tor", "Hide your IP from supported wallet services.", "security", enterPrivate),
        connectionOption("Public connection", "Wallet services can see your network address.", "laptop", enterPublic));
      dialog.dataset.screen = "choice";
    }
    async function enterPrivate() {
      screen("Opening the private wallet","Preparing your device for a Tor connection.","");
      const journey = connectionJourney();
      heading.after(journey.element); journey.show(0);
      try { await openPrivate(); }
      catch { screen("Private wallet unavailable","Allow local browser storage, then try again.","",
        button("Back",pick),button("Try again",enterPrivate)); }
    }
    async function openPrivate() {
      // Ordinary invitation fragments belong to their original service. Never forward them
      // to another origin or reinterpret an unpaired public wallet as a private wallet.
      const hash = location.hash;
      const { knownFileWallet, readyFileWallet, solePairedWallet } = await import("./file-setup-store.js");
      const gid = hash ? hash.slice(1) : solePairedWallet();
      const paired = readyFileWallet(gid);
      if (hash && !paired && !/^#[a-f0-9]{20}\.[A-Za-z0-9_-]{43}!file1\.[a-f0-9]{64}$/.test(hash)
          && !knownFileWallet(gid)) {
        if (document.documentElement.dataset.torWallet === "available" && validGateway(gateway)) {
          location.assign("/tor-wallet?connect=1" + hash); return;
        }
        screen("This link needs its original wallet", "Open this link with its supported connection, or open the private wallet without the link.", "",
          button("Back",pick),button("Open private wallet",() => location.assign("/openglass-dist/file-setup.html?session=setup")));
        return;
      }
      if (validGateway(gateway)) {
        try { sessionStorage.setItem("zigs-entry-gateway",JSON.stringify([Date.now(),gateway])); } catch {}
      }
      const target = "/openglass-dist/file-setup.html?session=" + (paired ? "tor" : "setup");
      location.assign(target + (paired ? "#" + gid : hash));
    }
    async function enterPublic() {
      dialog.oncancel = event => event.preventDefault();
      screen("Opening your wallet", "Your browser is loading the wallet on its current network.",
        "Wallet services may see your IP address. Signing keys stay on your device.");
      const journey = connectionJourney("public");
      heading.after(journey.element); journey.show(1);
      try {
        await loadWallet();
        stop(); window.removeEventListener("offline", offline);
        window.removeEventListener("pagehide", stop); window.removeEventListener("pageshow", restore);
        dialog.close(); dialog.remove(); openWallet();
      } catch {
        screen("Wallet could not open", "Reload to try the public connection again.", "",
          button("Reload", () => location.reload()));
      }
    }
    function privateRoute() {
      screen("Read-only Tor check", "Check a Tor exit, the Zcash testnet height and a public Solana devnet balance. The gateway and this site can see your network address.",
        validGateway(gateway) ? "This tab keeps wallet sync and signing paused. After checking the route you can look up a public devnet account."
          : "This deployment has no configured Tor gateway. In Tor Browser, choose the browser connection to use its routing.",
        button("Back", pick), ...(validGateway(gateway) ? [button("Connect and check", start, true)] : []));
    }
    function fail(message) {
      stop();
      screen("Tor check stopped", message, "Wallet sync is still paused.", button("Back", pick), button("Try again", start, true));
    }
    function start() {
      stop();
      if (!validGateway(gateway) || !globalThis.isSecureContext) {
        fail("A configured gateway and a secure browser context are required."); return;
      }
      const current = make("iframe", "", { title: "Isolated Tor connection", hidden: true,
        referrerPolicy: "no-referrer" });
      current.setAttribute("sandbox", "allow-scripts");
      const channel = new MessageChannel();
      frame = current; port = channel.port1;
      const steps = ["exit", "zcash", "solana", "complete"];
      let next = 0, height, balance, account = PUBLIC_TEST_ACCOUNT;
      const relay = reachableReaderOrigin() && document.documentElement.dataset.torRelayProbe === "1";
      let pulse;
      let stage = "Connect to the gateway and build a Tor circuit";
      screen("Checking the Tor route", "Connecting to the pinned gateway and building a circuit…",
        "Wallet sync is paused.", button("Cancel check", pick));
      function relayAction(operation) {
        stage = "Check the test relay"; clearTimeout(deadline);
        screen("Checking the test relay", "This check shares a synthetic pulse with other test sessions.",
          "Wallet signing and wallet records are outside this test channel.", button("Disconnect", pick));
        deadline = setTimeout(() => fail("The relay check timed out."), 65000);
        port.postMessage({ action: "relay", operation, previous: pulse });
      }
      port.onmessage = ({ data }) => {
        if (frame !== current) return;
        if (data?.state === "relay" && stage === "Check the test relay" &&
          (data.pulse === "empty" || /^[a-f0-9]{32}$/.test(data.pulse))) {
          clearTimeout(deadline); pulse = data.pulse;
          screen("Devnet relay check", pulse === "empty" ? "The test channel is empty." : "Latest test pulse: " + pulse.slice(0, 8),
            "Wait here, then send a test pulse from a second session. Reconnecting reads the latest pulse.",
            button("Disconnect", pick), button("Wait for a pulse", () => relayAction("wait")),
            button("Send test pulse", () => relayAction("pulse")));
          deadline = setTimeout(() => fail("The test relay session expired."), 120000);
          return;
        }
        if (data?.state === "business" && stage === "Read the signed Business snapshot" && Number.isSafeInteger(data.value) && data.value >= 0) {
          stop(); screen("Business access verified", "Your Business identity has access to " + data.value + " assigned wallets.",
            "This Tor read has ended. The original wallet is still on its own connection.", button("Back to connections", pick)); return;
        }
        if (next >= steps.length || !data || data.state !== steps[next++]) {
          fail("Could not complete this step: " + stage + "."); return;
        }
        if (data.state === "exit") { stage = "Read Zcash testnet"; detail.textContent = "Tor exit verified. Reading the Zcash testnet height…"; }
        else if (data.state === "zcash" && Number.isSafeInteger(data.value) && data.value > 0) {
          height = data.value; stage = "Read Solana devnet"; detail.textContent = "Zcash responded. Reading the public Solana devnet balance…";
        } else if (data.state === "solana" && Number.isSafeInteger(data.value) && data.value >= 0) balance = data.value;
        else if (data.state === "complete" && height && balance !== undefined) {
          clearTimeout(deadline);
          const time = new Date().toLocaleTimeString();
          screen("Tor read-only session", "Zcash testnet height " + height.toLocaleString() +
            ". Solana devnet balance " + balance.toLocaleString() + " lamports.",
            "Last verified at " + time + ". Only the entered public address is shared with the devnet RPC. Signing and wallet sync stay paused.");
          const label = make("label", "Public Solana devnet address", { className: "field tor-account-field" });
          const input = make("input", "", { className: "input", value: account, autocomplete: "off",
            spellcheck: false, maxLength: 44 });
          label.append(input); actions.before(label);
          actions.append(button("Disconnect", pick), button("Read through Tor", () => {
            const value = input.value.trim();
            if (!publicSolAddress(value)) {
              status.textContent = "Enter a valid public Solana devnet address."; input.focus(); return;
            }
            clearTimeout(deadline); next = 0; height = undefined; balance = undefined; account = value;
            stage = "Verify the Tor exit";
            screen("Checking the Tor route", "Verifying the exit before reading devnet data…",
              "Wallet sync is paused.", button("Cancel check", pick));
            deadline = setTimeout(() => fail("The private read timed out."), 90000);
            port.postMessage({ action: "read", account });
          }, true));
          if (relay) actions.append(button("Check test relay", () => relayAction("snapshot")));
          if (authorize) actions.append(button("Read my Business access", async () => {
            const request = authorize; authorize = null; clearTimeout(deadline);
            stage = "Read the signed Business snapshot";
            screen("Reading Business access", "Requesting a one-time signed read from the original devnet wallet…",
              "The signing key stays in the original tab.", button("Cancel check", pick));
            deadline = setTimeout(() => fail("The signed read expired."), 65000);
            try {
              const authorization = await request();
              if (frame === current) port.postMessage({ action: "business", authorization });
            } catch { if (frame === current) fail("Reopen the reader from the unlocked devnet treasury."); }
          }));
          deadline = setTimeout(() => fail("The idle Tor session expired. Reconnect to read again."), 120000);
        } else fail("The service returned an unexpected result.");
      };
      current.addEventListener("load", () => {
        if (frame === current) current.contentWindow.postMessage({ gateway, business: !!authorize, relay }, "*", [channel.port2]);
      }, { once: true });
      current.src = "/tor-check.html"; dialog.append(current);
      deadline = setTimeout(() => fail("The private route did not finish in time."), 120000);
    }
    dialog.oncancel = (event) => { event.preventDefault(); pick(); };
    const offline = () => { if (frame) fail("The browser went offline."); };
    window.addEventListener("offline", offline);
    window.addEventListener("pagehide", stop);
    const restore = (event) => { if (event.persisted && dialog.open) pick(); };
    window.addEventListener("pageshow", restore);
    dialog.showModal();
    const diagnostic = location.hash === "#tor-check";
    if (diagnostic) history.replaceState(null,"",location.pathname + location.search);
    if (authorize || diagnostic) privateRoute(); else pick();
  });
}
