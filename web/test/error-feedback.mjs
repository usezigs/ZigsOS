import assert from "node:assert/strict";
import { errorFeedback, errorPresentation } from "../error-feedback.js";

const secret = "https://rpc.invalid/private-key?token=secret";
for (const error of [Object.assign(Error(secret), { status: 429 }),
  Object.assign(Error(secret), { name: "TimeoutError" }),
  Object.assign(Error(secret), { name: "QuotaExceededError" }),
  Object.assign(Error(secret), { refused: false })]) {
  const result = errorFeedback(error);
  assert.ok(result.detail, "a known failure has a fixed diagnostic classification");
  assert.ok(!JSON.stringify(result).includes(secret),
    "classification does not copy payloads or credentials");
}
assert.match(errorFeedback(Object.assign(Error(secret), { refused: false })).message,
  /may still reach the network.*Check Activity/);
assert.match(errorFeedback(Object.assign(Error(secret), { refused: true })).message,
  /network refused/);
assert.match(errorFeedback(new TypeError("Failed to fetch")).message,
  /check the transaction status/i);
const stale = { code: "conflict", message: "Read the current document before retrying" };
const conflict = errorPresentation(stale);
assert.match(conflict.title, /wallet changed.*latest status/i);
assert.equal(conflict.recovery, "", "avoid a second generic banner instruction");
assert.equal(errorPresentation({ ...stale, message: "Approval changed" }).title,
  "Approval changed");
assert.match(errorPresentation({ ...stale, refused: false }).title, /may still reach the network/);
for (const message of ["This signature does not match the approved transaction.",
  "The payment no longer pays the checked wallet."]) {
  assert.deepEqual(errorFeedback(Error(message)), { message, detail: "" },
    "domain refusals stay intact");
  assert.deepEqual(errorPresentation(Error(message)), { title: message, detail: "", action: null },
    "domain refusals remain visible in inline feedback");
}
for (const raw of ["Network-looking but unknown validation error.",
  "Cannot read properties of undefined"]) {
  assert.deepEqual(errorPresentation(new TypeError(raw)),
    { title: raw, detail: "", action: null },
    "an unknown error keeps its own message without implying a safe retry");
}
assert.equal(errorFeedback(new TypeError("Cannot read properties of undefined")).detail, "",
  "the diagnostic-only recovery client does not log raw unknown errors");
console.log("error-feedback: known failures, uncertain submissions, "
  + "credential exclusion and validation preservation ok");
