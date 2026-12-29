import {
  openHardwareSoftwareSeat, sealHardwareSoftwareSeat,
} from "../../hardware/software-seat-backup.js";
import { proveTestSoftwarePair } from "./test-signing.js";

const chains = ["zcash", "solana"];

async function restoreSeat(enrollment, peer, artifacts, engineContext) {
  const seat = peer.seat.number;
  const context = { enrollment, seat, ...engineContext };
  const stages = Object.fromEntries(chains.map(chain =>
    [chain, artifacts.get(chain).stages.find(stage => stage.seat === seat)]));
  const password = crypto.getRandomValues(new Uint8Array(24)).toHex();
  const file = await sealHardwareSoftwareSeat({ seed: peer.seed, chains: stages },
    context, password);
  const archived = { seat, rosterHash: enrollment.rosterHash, ...engineContext };
  return openHardwareSoftwareSeat(file, archived, password);
}

function backupWorker(engine) {
  if (typeof Worker !== "function") {
    return { call: (method, ...args) => engine[method](...args), close() {} };
  }
  const worker = new Worker(new URL("../../worker.js", import.meta.url), { type: "module" });
  let id = 0;
  let waiting;
  worker.onmessage = ({ data }) => {
    if (waiting?.id !== data.id) return;
    const { resolve, reject } = waiting;
    waiting = undefined;
    if (data.ok) resolve(data.out);
    else reject(new Error("The backup operation failed"));
  };
  worker.onerror = () => {
    waiting?.reject(new Error("The software backup worker stopped"));
    waiting = undefined;
  };
  return {
    call(method, ...args) {
      return new Promise((resolve, reject) => {
        waiting = { id: ++id, resolve, reject };
        worker.postMessage({ id, method, args });
      });
    },
    close() { worker.terminate(); },
  };
}


/** Restore two disposable software seats and use them without any device exchanges. */
export async function rehearseTestSoftwareRecovery(enrollment, peers, artifacts) {
  const engines = Object.fromEntries(chains.map(chain => [chain, artifacts.get(chain)?.wasm]));
  if (!engines.zcash || !engines.solana) {
    throw new Error("Complete both test key exchanges first");
  }
  const worker = backupWorker(engines.zcash);
  const restored = [];
  try {
    for (const peer of peers) {
      restored.push(await restoreSeat(
        enrollment, peer, artifacts, { engines, cipher: worker.call },
      ));
    }
    for (const chain of chains) {
      const seats = restored.map(seat => ({ seat: seat.seat, ...seat[chain] }));
      proveTestSoftwarePair(engines[chain], seats);
    }
  } finally {
    worker.close();
  }
  return Object.freeze({ zcash: true, solana: true });
}
