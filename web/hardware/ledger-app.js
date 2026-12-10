const APP_CLASS = 0xe7;
const APP_INFO = 0x01;
const RUN_FIXED_VECTORS = 0x02;
const STORAGE_STATUS = 0x03;
const ADVANCE_STORAGE = 0x04;
const PROTOCOL_MAJOR = 1;
const MIN_PROTOCOL_MINOR = 1;
const MAGIC = Uint8Array.of(0x5a, 0x49, 0x47, 0x53);
const APP_INFO_SIZE = 12;
const FIXED_VECTOR_SIZE = 4;
const STORAGE_COUNTER_SIZE = 8;

const APP_STATUS = new Map([
  [0x5515, "device-locked"],
  [0x6700, "invalid-request"],
  [0x6985, "device-rejected"],
  [0x6a80, "invalid-request"],
  [0x6a86, "invalid-request"],
  [0x6d00, "wrong-app"],
  [0x6e00, "wrong-app"],
  [0x6e01, "wrong-app"],
  [0x6e02, "invalid-request"],
  [0x6e03, "invalid-request"],
]);

export class LedgerAppError extends Error {
  constructor(code) {
    super(code);
    this.name = "LedgerAppError";
    this.code = code;
  }
}

async function exchange(transport, instruction, timeoutMs) {
  const request = Uint8Array.of(APP_CLASS, instruction, 0, 0, 0);
  const bytes = await transport.exchange(request, timeoutMs);
  if (!(bytes instanceof Uint8Array) || bytes.length < 2) {
    throw new LedgerAppError("invalid-response");
  }
  const status = (bytes.at(-2) << 8) | bytes.at(-1);
  if (status !== 0x9000) {
    throw new LedgerAppError(APP_STATUS.get(status) ?? "device-error");
  }
  return bytes.subarray(0, -2);
}

/** App-reported metadata. This response does not authenticate the device or the app. */
export async function readLedgerAppInfo(transport) {
  const bytes = await exchange(transport, APP_INFO);
  if (bytes.length !== APP_INFO_SIZE || !MAGIC.every((byte, i) => byte === bytes[i])) {
    throw new LedgerAppError("wrong-app");
  }
  if (bytes[4] !== PROTOCOL_MAJOR || bytes[5] < MIN_PROTOCOL_MINOR) {
    throw new LedgerAppError("unsupported-app-version");
  }
  const info = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  return Object.freeze({
    protocolMajor: bytes[4],
    protocolMinor: bytes[5],
    appVersion: [bytes[6], bytes[7], bytes[8]].join("."),
    deviceClass: bytes[9],
    capabilities: info.getUint16(10),
  });
}

/** Bring-up only. Firmware selects the public inputs. There is no host scalar or point input. */
export async function runLedgerFixedVectors(transport) {
  const bytes = await exchange(transport, RUN_FIXED_VECTORS, 60_000);
  if (bytes.length !== FIXED_VECTOR_SIZE || bytes.some(byte => byte > 1)) {
    throw new LedgerAppError("invalid-response");
  }
  return {
    pallas: bytes[0] === 1,
    ed25519: bytes[1] === 1,
    entropySource: bytes[2] === 1,
    solanaAddress: bytes[3] === 1,
  };
}

function storageCounter(bytes) {
  if (bytes.length !== STORAGE_COUNTER_SIZE) throw new LedgerAppError("invalid-response");
  return new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).getBigUint64(0);
}

export async function readLedgerTestCounter(transport) {
  return storageCounter(await exchange(transport, STORAGE_STATUS));
}

export async function advanceLedgerTestCounter(transport) {
  return storageCounter(await exchange(transport, ADVANCE_STORAGE, 60_000));
}
