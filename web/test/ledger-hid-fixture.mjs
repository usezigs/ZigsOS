export function installFixture(createDevice, protocol = 7) {
  const commands = [];

  async function prepare(request) {
    const key = await crypto.subtle.generateKey("Ed25519", true, ["sign", "verify"]);
    const identity = new Uint8Array(await crypto.subtle.exportKey("raw", key.publicKey));
    const keys = new Uint8Array(96);
    keys.set(identity);
    keys.fill(2, 32, 64);
    keys.fill(3, 64);
    const domain = new TextEncoder().encode("Zigs_HardwarePair_v1\0");
    const transcript = Uint8Array.of(...domain, ...request, ...keys);
    return { keys, transcript, signingKey: key.privateKey };
  }

  function sendReply(device, command, body) {
    let offset = 0;
    let sequence = 0;
    while (offset < body.length) {
      const first = sequence === 0;
      const frame = new Uint8Array(64);
      frame.set(command.subarray(0, 3));
      const header = new DataView(frame.buffer);
      header.setUint16(3, sequence);
      if (first) header.setUint16(5, body.length);
      const start = first ? 7 : 5;
      const part = body.subarray(offset, offset + 64 - start);
      frame.set(part, start);
      device.dispatchEvent(Object.assign(new Event("inputreport"), { data: header, reportId: 0 }));
      sequence += 1;
      offset += part.length;
    }
  }


  const device = createDevice(commands, prepare, sendReply, protocol);
  const hid = new EventTarget();
  hid.requestDevice = async () => [device];
  Object.defineProperty(navigator, "hid", { value: hid, configurable: true });
  Object.assign(window, {
    probeCommands: commands,
    unplugProbe: () => hid.dispatchEvent(Object.assign(new Event("disconnect"), { device })),
  });
}

export function createDevice(commands, prepare, sendReply, protocol) {
  class Device extends EventTarget {
    vendorId = 0x2c97;
    opened = false;
    #pending;
    #batch;
    #paired;
    #rosterPrefix;
    #rosterHash;

    async open() { this.opened = true; }
    async close() { this.opened = false; }

    async #pair(instruction, payload) {
      if (instruction === 0x10) {
        this.#pending = await prepare(payload);
        return Uint8Array.of(...this.#pending.keys, 0x90, 0);
      }
      const pending = this.#pending;
      this.#pending = undefined;
      const hash = new Uint8Array(await crypto.subtle.digest("SHA-256", pending.transcript));
      if (!hash.every((byte, i) => payload[i] === byte)) return Uint8Array.of(0x6a, 0x80);
      const signature = new Uint8Array(
        await crypto.subtle.sign("Ed25519", pending.signingKey, pending.transcript),
      );
      this.#paired = pending.signingKey;
      return Uint8Array.of(...signature, 0x90, 0);
    }

    async #roster(instruction, payload) {
      if (instruction === 0x20 && payload.length === 224) {
        this.#rosterPrefix = payload.slice();
        return Uint8Array.of(0x90, 0);
      }
      if (instruction === 0x21) return this.#approveRoster(payload);
      if (instruction === 0x22 && this.#rosterHash && payload.length === 192) {
        return Uint8Array.of(...this.#rosterHash, 0x90, 0);
      }
      return Uint8Array.of(0x69, 0x82);
    }

    async #approveRoster(payload) {
      if (!this.#paired || !this.#rosterPrefix) return Uint8Array.of(0x69, 0x82);
      const roster = Uint8Array.of(...this.#rosterPrefix, ...payload);
      this.#rosterHash = new Uint8Array(await crypto.subtle.digest("SHA-256", roster));
      const domain = new TextEncoder().encode("Zigs_HardwareRosterConsent_v1\0");
      const message = Uint8Array.of(...domain, ...this.#rosterHash, 3);
      const signature = await crypto.subtle.sign("Ed25519", this.#paired, message);
      return Uint8Array.of(...new Uint8Array(signature), 0x90, 0);
    }

    #command(frame) {
      const header = new DataView(frame.buffer, frame.byteOffset, frame.byteLength);
      const first = header.getUint16(3) === 0;
      if (first) this.#batch = { bytes: new Uint8Array(header.getUint16(5)), count: 0 };
      const batch = this.#batch;
      const start = first ? 7 : 5;
      const addition = frame.subarray(start, start + batch.bytes.length - batch.count);
      batch.bytes.set(addition, batch.count);
      batch.count += addition.length;
      return batch.count === batch.bytes.length ? batch.bytes : undefined;
    }

    async sendReport(_, frame) {
      const command = this.#command(frame);
      if (!command) return;
      const instruction = command[1];
      commands.push(instruction);
      if (typeof globalThis.exchangeWithFlexEmulator === "function") {
        const response = await globalThis.exchangeWithFlexEmulator(Array.from(command));
        sendReply(this, frame, Uint8Array.from(response));
        return;
      }
      const payload = command.subarray(5);
      if (instruction === 0x10 || instruction === 0x11) {
        sendReply(this, frame, await this.#pair(instruction, payload));
        return;
      }
      if (instruction >= 0x20 && instruction <= 0x22) {
        sendReply(this, frame, await this.#roster(instruction, payload));
        return;
      }
      this.#pending = undefined;
      await this.#sendProbe(frame, instruction, payload);
    }

    async #sendProbe(frame, instruction, payload) {
      const data = {
        1: [0x5a, 0x49, 0x47, 0x53, 1, protocol, 0, Math.min(protocol + 1, 9), 0, 1, 0, 0],
        2: [1, 1, 1, 1],
        3: [0, 0, 0, 0, 0, 0, 0, 1],
        5: [1, 0],
        0x2f: [0],
        0x30: [...new Uint8Array(32).fill(0x2f), 0, 0, 0, 0, 0, 0, 0, payload[0],
          payload[0] === 1 ? 2 : 3],
      }[instruction];
      const status = [4, 0x23].includes(instruction) ? [0x69, 0x85] : [0x90, 0];
      if (instruction === 2) await new Promise(resolve => setTimeout(resolve, 150));
      sendReply(this, frame, Uint8Array.of(...(data ?? []), ...status));
    }
  }

  return new Device();
}
