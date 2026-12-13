// Validate a phase report locally. No network, screenshots or identity information.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";

const read = file => readFileSync(new URL("../docs/reviews/6.4/" + file, import.meta.url), "utf8");
const rubric = read("rubric.md");
assert.equal(createHash("sha256").update(rubric).digest("hex"),
  "19e0fcf802e09c0b4a62633400c5155bbb0d9ff7662ca43ed72ef7597982363c", "The phase-zero scoring contract changed");
const categories = rubric.split("\n").filter(line => /^\d+\|/.test(line))
  .map(line => line.split("|"));
assert.equal(categories.length, 50);
const omitted = [48, 50];
const eligible = categories.filter(([id]) => !omitted.includes(+id));
const average = list => (list.reduce((a, b) => a + b, 0) / list.length).toFixed(2);
assert.equal(average(categories.map(row => +row[2])), "75.50");
const reference = average(eligible.map(row => +row[2]));
console.log("6.3 editorial reference (48 eligible)", reference);

function evaluate(phase) {
  assert.match(phase, /^phase-[0-8](?:-\d+)?$/);
  const report = read(phase + ".md");
  const rows = report.split("\n").filter(line => /^\d+\|/.test(line));
  assert.equal(rows.length, 50, "Every phase must report all fifty rows");
  const scored = [];
  for (const [index, row] of rows.entries()) {
    const [id, marks, points, note] = row.split("|").map(s => s.trim());
    assert.equal(+id, index + 1);
    assert.equal(id, categories[index][0]);
    assert.ok(note?.length >= 12, "Missing evidence or gap in row " + id);
    if (omitted.includes(+id)) {
      assert.equal(marks, "excluded");
      assert.equal(points, "—");
      continue;
    }
    assert.match(marks, /^[012]{5} [012]{5}$/);
    const score = marks.replace(" ", "").split("").reduce((sum, m) => sum + 5 * Number(m), 0);
    assert.equal(String(score), points, "Score mismatch at row " + id);
    scored.push(score);
  }
  console.log(phase, { average: average(scored), lowest: Math.min(...scored),
    targetMet: scored.filter(score => score >= 95).length, eligible: scored.length });
  return scored;
}

const args = process.argv.slice(2);
const phases = args.filter(arg => arg !== "--require-target");
const scores = (phases.length ? phases : ["phase-0"]).map(evaluate);
if (args.includes("--require-target")) {
  assert.ok(scores.at(-1).every(score => score >= 95), "Individual scores below 95 remain");
}
// Arithmetic alone cannot establish review quality, evidence sufficiency or release readiness.
