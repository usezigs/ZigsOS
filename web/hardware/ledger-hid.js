const LEDGER_VENDOR = 0x2c97;
const LEDGER_USAGE_PAGE = 0xffa0;
const APDU_TAG = 0x05;
const REPORT_LENGTH = 64;
const HEADER_LENGTH = 5;
const FIRST_HEADER_LENGTH = 7;
const MAX_COMMAND_LENGTH = 260;
const MAX_REPLY_LENGTH = 4096;

export class LedgerTransportError extends Error {
  constructor(code) {
    super(code);
    this.name = "LedgerTransportError";
    this.code = code;
  }
}

function* reports(command, channel) {
  let offset = 0;
  let sequence = 0;
  while (offset < command.length) {
    const report = new Uint8Array(REPORT_LENGTH);
    const header = new DataView(report.buffer);
    header.setUint16(0, channel);
    header.setUint8(2, APDU_TAG);
    header.setUint16(3, sequence);
    if (sequence === 0) header.setUint16(HEADER_LENGTH, command.length);
    const start = sequence === 0 ? FIRST_HEADER_LENGTH : HEADER_LENGTH;
    const data = command.subarray(offset, offset + REPORT_LENGTH - start);
    report.set(data, start);
    yield report;
    offset += data.length;
    sequence += 1;
  }
}

function validCommand(command) {
  return command instanceof Uint8Array && command.length >= 5
    && command.length <= MAX_COMMAND_LENGTH && command[4] === command.length - 5;
}

function validTimeout(timeoutMs) {
  return Number.isInteger(timeoutMs) && timeoutMs >= 1 && timeoutMs <= 180_000;
}

class Reply {
  #bytes;
  #offset = 0;
  #sequence = 0;

  constructor(channel) {
    this.channel = channel;
  }

  append(report) {
    if (report.byteLength < HEADER_LENGTH || report.byteLength > REPORT_LENGTH) {
      throw new LedgerTransportError("invalid-report");
    }
    if (report.getUint16(0) !== this.channel) return;
    const start = this.#payloadOffset(report);
    if (this.#sequence === 0) this.#allocate(report.getUint16(HEADER_LENGTH));
    const remaining = this.#bytes.length - this.#offset;
    const size = Math.min(remaining, report.byteLength - start);
    const data = new Uint8Array(report.buffer, report.byteOffset + start, size);
    this.#bytes.set(data, this.#offset);
    this.#offset += size;
    this.#sequence += 1;
    if (this.#offset === this.#bytes.length) return this.#bytes;
    if (report.byteLength !== REPORT_LENGTH) throw new LedgerTransportError("invalid-report");
  }

  #payloadOffset(report) {
    if (report.getUint8(2) !== APDU_TAG || report.getUint16(3) !== this.#sequence) {
      throw new LedgerTransportError("invalid-report");
    }
    const start = this.#sequence === 0 ? FIRST_HEADER_LENGTH : HEADER_LENGTH;
    if (report.byteLength <= start) throw new LedgerTransportError("invalid-report");
    return start;
  }

  #allocate(length) {
    if (length < 2 || length > MAX_REPLY_LENGTH) {
      throw new LedgerTransportError("invalid-reply-length");
    }
    this.#bytes = new Uint8Array(length);
  }
}

export function ledgerHidAvailable() {
  return globalThis.isSecureContext === true && typeof globalThis.navigator?.hid?.requestDevice
    === "function";
}

/** Call directly from the Connect button's user gesture. */
export async function connectLedgerHid(hid = globalThis.navigator?.hid) {
  if (!hid) throw new LedgerTransportError("unsupported-browser");
  let devices;
  try {
    devices = await hid.requestDevice({
      filters: [{ vendorId: LEDGER_VENDOR, usagePage: LEDGER_USAGE_PAGE }],
    });
  } catch {
    throw new LedgerTransportError("permission-denied");
  }
  if (devices.length !== 1) throw new LedgerTransportError("device-not-selected");
  const [device] = devices;
  if (device.vendorId !== LEDGER_VENDOR) throw new LedgerTransportError("unsupported-device");
  try {
    await device.open();
  } catch {
    throw new LedgerTransportError("device-unavailable");
  }
  return new LedgerHid(hid, device);
}

class LedgerHid {
  #channel = crypto.getRandomValues(new Uint16Array(1))[0];
  #active;
  #closed = false;
  #closing;
  #connectionEnded = new AbortController();
  #hid;
  #device;

  constructor(hid, device) {
    this.#hid = hid;
    this.#device = device;
    hid.addEventListener("disconnect", this.#onDisconnect);
  }

  get disconnected() { return this.#connectionEnded.signal; }

  #onDisconnect = (event) => {
    if (event.device === this.#device) this.#close("disconnected");
  };

  exchange(command, timeoutMs = 10_000) {
    if (this.#closed) throw new LedgerTransportError("disconnected");
    if (this.#active) throw new LedgerTransportError("exchange-in-progress");
    if (!validCommand(command) || !validTimeout(timeoutMs)) {
      throw new LedgerTransportError("invalid-command");
    }
    const reply = new Reply(this.#channel);
    return new Promise((resolve, reject) => {
      const receive = (event) => {
        if (event.reportId !== 0) return;
        try {
          const complete = reply.append(event.data);
          if (complete) finish(null, complete);
        } catch (error) {
          this.#close(error.code ?? "invalid-report");
        }
      };
      const finish = (error, bytes) => {
        if (this.#active !== finish) return;
        clearTimeout(timer);
        this.#device.removeEventListener("inputreport", receive);
        this.#active = undefined;
        if (error) reject(error);
        else resolve(bytes);
      };
      const timer = setTimeout(() => this.#close("timeout"), timeoutMs);
      this.#active = finish;
      this.#device.addEventListener("inputreport", receive);
      this.#send(command.slice(), finish).catch(() => {
        if (this.#active === finish) this.#close("exchange-failed");
      });
    });
  }

  async #send(command, finish) {
    for (const frame of reports(command, this.#channel)) {
      if (this.#active !== finish) return;
      await this.#device.sendReport(0, frame);
    }
  }

  #close(reason) {
    if (this.#closed) return this.#closing;
    this.#closed = true;
    this.#hid.removeEventListener("disconnect", this.#onDisconnect);
    const error = new LedgerTransportError(reason);
    this.#active?.(error);
    // A failed exchange may have reached the device. Never retry or reuse its connection.
    this.#closing = Promise.resolve().then(() => {
      if (this.#device.opened) return this.#device.close();
    }).catch(() => {});
    this.#connectionEnded.abort(error);
    return this.#closing;
  }

  close() {
    return this.#close("closed");
  }
}
