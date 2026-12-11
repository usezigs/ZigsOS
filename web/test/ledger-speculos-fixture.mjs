import { setTimeout as pause } from "node:timers/promises";

const origin = process.env.ZIGS_LEDGER_EMULATOR_ORIGIN ?? "http://127.0.0.1:8898";
const prompts = new Map([
  [0x02, { choice: "Run test" }],
  [0x04, { choice: "Run test" }],
  [0x08, { review: "Review private SOL" }],
  [0x09, { review: "Review test payment" }],
  [0x0a, { review: "Review test payment" }],
  [0x42, { review: "Review test payment" }],
  [0x11, { review: "Pair a test device" }],
  [0x21, { review: "Check the roster" }],
  [0x2e, { choice: "Save test data" }],
  [0x31, { review: "Run signing test?" }],
]);

async function json(path, value, timeout = 8_000) {
  const request = value ? { method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify(value) } : {};
  const response = await fetch(origin + path, { ...request, signal: AbortSignal.timeout(timeout) });
  if (!response.ok) throw new Error("Speculos " + path + " HTTP " + response.status);
  return response.json();
}

const screen = async () => (await json("/events?currentscreenonly=true")).events;
const swipe = () => json("/finger", {
  action: "press-and-release", x: 405, y: 306, x2: 80, y2: 306, delay: 0.1,
});
const touch = (y, delay = 0.1) => json("/finger", { action: "press-and-release", x: 240, y, delay });

async function approveChoice(label, done) {
  for (let count = 0; count < 60 && !done(); count++) {
    await pause(150);
    const button = (await screen()).find(event => event.text.trim() === label);
    if (button) {
      await touch(button.y + 18);
      return;
    }
  }
}

async function approveReview(title, done, observed) {
  let reviewed = false;
  let previous = "";
  let acted = "";
  for (let count = 0; count < 60 && !done(); count++) {
    await pause(150);
    const events = await screen();
    const lines = events.map(event => event.text.trim());
    const key = lines.join("|");
    const settled = key === previous;
    previous = key;
    if (observed && !settled) continue;
    if (key === acted && count % 5 !== 0) continue;
    acted = key;
    reviewed ||= lines.includes(title);
    if (!reviewed) continue;
    if (observed) for (const line of lines) observed.add(line);
    const hold = events.find(event => event.text.trim() === "Hold to sign");
    if (hold) {
      await touch(hold.y + 18, 2.2);
      return;
    }
    await swipe();
  }
}

export async function exchange(request, timeout = 15_000, observed) {
  const prompt = prompts.get(request[1]);
  let done = false;
  const response = json("/apdu", { data: request.toHex() }, Math.min(timeout, 60_000))
    .finally(() => { done = true; });
  const acknowledgement = prompt?.choice ? approveChoice(prompt.choice, () => done)
    : prompt?.review && approveReview(prompt.review, () => done, observed);
  const [reply] = await Promise.all([response, acknowledgement]);
  return Uint8Array.fromHex(reply.data);
}
