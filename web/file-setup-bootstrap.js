// File setup starts only after its whole local application has been saved for offline reload.
import { connectionJourney } from "./connection-journey.js";
const notice = document.getElementById("file-start");
async function start() {
  try {
    const mode = new URLSearchParams(location.search).get("session");
    if (["setup","tor"].includes(mode)) {
      const journey = connectionJourney(); journey.show(0);
      const title = document.createElement("h2"); title.textContent = "Preparing your device";
      const copy = document.createElement("p"); copy.textContent = "Saving and verifying the wallet files before connecting to Tor.";
      notice.className = "connection-install";
      notice.replaceChildren(title,journey.element,copy);
    }
    const scope = "/openglass-dist/file-setup";
    if (!isSecureContext || !navigator.serviceWorker || !navigator.locks) throw new Error();
    const worker = "/openglass-dist/file-setup-sw.js";
    if (navigator.serviceWorker.controller?.scriptURL !== location.origin + worker) {
      await navigator.serviceWorker.register(worker, { scope, updateViaCache: "none" });
      await new Promise((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error()), 120000);
        const check = () => {
          if (navigator.serviceWorker.controller?.scriptURL !== location.origin + worker) return;
          clearTimeout(timer); navigator.serviceWorker.removeEventListener("controllerchange", check);
          resolve();
        };
        navigator.serviceWorker.addEventListener("controllerchange", check); check();
      });
    }
    notice.remove();
    await import("/openglass-dist/app.js");
  } catch {
    if (!notice.isConnected) document.body.prepend(notice);
    notice.textContent = "File setup could not load. Open this page online in a secure browser with storage enabled, then reload.";
  }
}
void start();
