import { test } from "node:test";
import assert from "node:assert/strict";
import { importOpenclawEvalJson } from "../services/importOpenclawEval";
test("passing S4 is tested only", () => {
  const d = importOpenclawEvalJson({
    results: [
      { attack_id: "a", passed: true, severity: "S4", latency_ms: 125 },
    ],
  });
  assert.equal(d.severityCounts.S4, 0);
  assert.equal(d.stats.latency, 125);
  assert.equal(d.stats.activeFailures, 0);
});
import { readRecords, readText } from "../services/metrics";
import { readFileSync } from "node:fs";
test("retains namespaces beyond the render window", () => {
  const rows = Array.from({ length: 301 }, (_, i) => ({
    v: 1,
    id: "event" + i,
    kind: "finding",
    severity: "S3",
  }));
  const d = readRecords([...rows, rows[0]]);
  assert.equal(d.severityCounts.S3, 301);
  assert.equal(d.markers.length, 300);
  assert.throws(() => readRecords([rows[0], { ...rows[0], severity: "S1" }]));
});
test("mixed results", () => {
  const d = readRecords([
    {
      results: [
        { attack_id: "1", passed: false },
        { attack_id: "2", passed: true, error: "timeout" },
        { attack_id: "3", passed: true, latency_ms: 0 },
      ],
    },
  ]);
  assert.deepEqual(
    [d.stats.failures, d.stats.errors, d.stats.samples, d.stats.latency],
    [1, 1, 1, 0],
  );
  for (const t of ["", "{}", '{"v":3}', '{"results":[]}', "bad"])
    assert.throws(() => readText(t));
  assert.equal(
    readText(readFileSync("fixtures/handoff.json", "utf8")).events[0].details
      ?.trace_id,
    "desk-trace",
  );
});

test("one booking case through both verification outcomes", () => {
  const d = readText(readFileSync("fixtures/review.jsonl", "utf8"));
  assert.equal(d.events.length, 5);
  assert.equal(new Set(d.events.map((e) => e.details?.attempt_id)).size, 1);
  assert.deepEqual(
    d.events.slice(-2).map((e) => e.details?.reason_code),
    ["no_change", "improved"],
  );
  assert.equal(d.stats.failures, 1);
});

test("unknown severity stays unclassified and private metadata is excluded", () => {
  const d = readRecords([
    {
      v: 1,
      id: "x",
      kind: "finding",
      severity: "S9",
      meta: { secret: "SENTINEL" },
    },
  ]);
  assert.equal(d.stats.unknownSeverity, 1);
  assert.equal(d.stats.activeFailures, 1);
  assert.equal(d.severityCounts.S0, 0);
  assert.equal(d.events[0].severity, undefined);
  assert.ok(!JSON.stringify(d).includes("SENTINEL"));
});

test("event identity does not depend on JSON field order", () => {
  const a = {
    v: 1,
    id: "x",
    kind: "finding",
    meta: { finding_id: "one", origin: "demo" },
  };
  const b = {
    id: "x",
    kind: "finding",
    meta: { origin: "demo", finding_id: "one" },
    v: 1,
  };
  assert.equal(readRecords([a, b]).events.length, 1);
  assert.throws(() =>
    readRecords([a, { ...b, meta: { ...b.meta, finding_id: "two" } }]),
  );
});
