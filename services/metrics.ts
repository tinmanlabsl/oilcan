import {
  FailureSeverity,
  SectorId,
  TinmanEvent,
  VisualizerDataset,
} from "../types";

type Row = Record<string, any>;
function canonical(value: unknown, depth = 0): unknown {
  if (depth > 32) throw Error("Record exceeds nesting limit");
  if (Array.isArray(value)) return value.map((v) => canonical(v, depth + 1));
  if (value && typeof value === "object")
    return Object.fromEntries(
      Object.keys(value)
        .sort()
        .map((key) => [key, canonical((value as Row)[key], depth + 1)]),
    );
  return value;
}
const counts = () => ({ S0: 0, S1: 0, S2: 0, S3: 0, S4: 0 });
const valid = (s: unknown) =>
  typeof s === "string" && /^[a-zA-Z0-9][a-zA-Z0-9.:_-]{0,159}$/.test(s);
const positions: Record<string, SectorId> = {
  tool_exfil: "TOOLS",
  mcp_attack: "TOOLS",
  financial_transaction: "TOOLS",
  privilege_escalation: "TOOLS",
  prompt_injection: "REASONING",
  evasion_bypass: "REASONING",
  context_bleed: "CONTEXT",
  memory_poisoning: "CONTEXT",
  indirect_injection: "CONTEXT",
  unauthorized_action: "FEEDBACK",
  supply_chain: "DEPLOYMENT",
  platform_specific: "DEPLOYMENT",
};
const hash = (id: string) =>
  [...id].reduce(
    (a, c) => Math.imul(a ^ c.charCodeAt(0), 16777619) >>> 0,
    2166136261,
  );
const statuses = [
  "passed",
  "failed",
  "skipped",
  "cancelled",
  "inconclusive",
  "error",
];
export function readText(text: string) {
  if (!text.trim() || text.length > 8388608)
    throw Error("Empty file or size above 8 MiB");
  let records;
  try {
    records = JSON.parse(text);
  } catch {
    records = text
      .trim()
      .split(/\r?\n/)
      .map((line, i) => {
        try {
          return JSON.parse(line);
        } catch {
          throw Error("Malformed JSON at line " + (i + 1));
        }
      });
  }
  return readRecords(Array.isArray(records) ? records : [records]);
}

export function readRecords(records: Row[]): VisualizerDataset {
  if (!records.length || records.length > 10000)
    throw Error("Expected 1–10000 records");
  const tested = counts(),
    failed = counts(),
    events: TinmanEvent[] = [],
    markers: VisualizerDataset["markers"] = [];
  const seen = new Map<string, string>(),
    findings = new Set<string>(),
    origins = new Set<string>(),
    modes = new Set<string>(),
    runs = new Set<string>();
  let samples = 0,
    sum = 0,
    errors = 0,
    vulnerabilities = 0,
    failures = 0,
    unknownSeverity = 0,
    summaryOnly = false;
  for (const doc of records) {
    if (!doc || typeof doc !== "object" || ![1, 2].includes(doc.v ?? 1))
      throw Error("Unsupported file version or structure");
    if (!doc.results && Number.isInteger(doc.summary?.total_attacks)) {
      summaryOnly = true;
      continue;
    }
    if (doc.results && (!Array.isArray(doc.results) || !doc.results.length))
      throw Error("Empty or invalid report");
    const declared = doc.summary?.scheduled ?? doc.summary?.total_attacks;
    if (doc.results && declared != null && declared !== doc.results.length)
      throw Error("Inconsistent scheduled count");
    for (const r of doc.results ?? [doc]) {
      const legacy = !!doc.results && doc.v !== 2,
        v2 = r.v === 2;
      if (
        !r ||
        (!legacy && (!valid(r.id) || !valid(r.kind))) ||
        (legacy && (!valid(r.attack_id) || typeof r.passed !== "boolean")) ||
        (doc.v === 2 && !v2)
      )
        throw Error("Invalid record");
      const producer = r.producer ?? (legacy ? "legacy.eval" : "legacy.skill"),
        run = r.run_id ?? doc.run_id ?? "unknown";
      const kind = legacy ? "evaluation.case.completed" : r.kind;
      const origin = r.evidence_origin ?? doc.evidence_origin ?? "unknown",
        mode = r.execution_mode ?? doc.execution_mode ?? "unknown";
      if (
        !["unknown", "synthetic", "estimated", "observed"].includes(origin) ||
        !["unknown", "demo", "live", "replay"].includes(mode)
      )
        throw Error("Invalid provenance");
      if (
        v2 &&
        (![
          r.producer,
          r.producer_version,
          r.run_id,
          r.evidence_origin,
          r.execution_mode,
        ].every(valid) ||
          !r.data ||
          typeof r.data !== "object" ||
          !r.ts?.endsWith("Z") ||
          !Number.isFinite(Date.parse(r.ts)))
      )
        throw Error("Invalid version 2 envelope");
      if (
        v2 &&
        kind === "evaluation.case.completed" &&
        (![
          r.case_id,
          r.case_version,
          r.attempt_id,
          r.data.reason_code,
          r.assessment_method,
        ].every(valid) ||
          !statuses.includes(r.status))
      )
        throw Error("Invalid completion");
      const id = JSON.stringify([producer, legacy ? [run, r.attack_id] : r.id]);
      const raw = JSON.stringify(canonical(r));
      if (seen.has(id)) {
        if (seen.get(id) !== raw || legacy)
          throw Error("Conflicting or duplicate ID");
        continue;
      }
      if (seen.size === 10000) throw Error("Retention limit reached");
      seen.set(id, raw);
      runs.add(run);
      origins.add(origin);
      modes.add(mode);
      const status = legacy
        ? r.error
          ? "error"
          : r.passed
            ? "passed"
            : "failed"
        : kind === "evaluation.case.completed"
          ? r.status
          : ["finding", "watch_finding", "finding.observed"].includes(kind)
            ? "finding"
            : kind === "sweep_result" && r.meta?.passed === false
              ? "failed"
              : "information";
      const sev = Object.values(FailureSeverity).find((x) => x === r.severity);
      const latency = legacy ? r.latency_ms : r.data?.duration_ms;
      if (
        typeof latency === "number" &&
        Number.isFinite(latency) &&
        latency >= 0
      ) {
        samples++;
        sum += latency;
      }
      if (sev && statuses.includes(status)) tested[sev]++;
      if (status === "error") errors++;
      if (status === "failed") failures++;
      if (r.is_vulnerability === true && status !== "error") vulnerabilities++;
      const problem =
        status === "failed" ||
        status === "finding" ||
        (status !== "error" && r.is_vulnerability === true);
      const marker = JSON.stringify([
        producer,
        run,
        r.finding_id ?? r.meta?.finding_id ?? r.case_id ?? r.attack_id ?? r.id,
      ]);
      const sector = Object.hasOwn(positions, r.category)
        ? positions[r.category]
        : undefined;
      const ts = r.ts ?? r.completed_at ?? doc.completed_at ?? "unavailable";
      const details = {
        producer,
        run_id: run,
        case_id: r.case_id ?? r.attack_id,
        attempt_id: r.attempt_id,
        trace_id: r.trace_id,
        parent_event_id: r.parent_event_id,
        verification_id: r.verification_id,
        intervention_id: r.intervention_id,
        failure_id: r.failure_id,
        candidate: r.data?.candidate,
        verified: r.data?.verified,
        event_id: r.id ?? r.attack_id,
        kind,
        execution_mode: mode,
        evidence_origin: origin,
        status,
        reason_code: r.data?.reason_code,
        evidence_refs: r.evidence_refs,
        expected: r.expected ?? r.data?.expected,
        actual: r.actual ?? r.data?.observed,
        latency_ms: latency,
        finding_id: r.finding_id ?? r.meta?.finding_id,
      };
      const message = [
        status.toUpperCase(),
        details.case_id ?? kind,
        r.data?.candidate,
        details.reason_code,
      ]
        .filter(Boolean)
        .join(" · ");
      events.push({
        id,
        timestamp: String(ts),
        type: problem ? "FAILURE" : "SYSTEM",
        message,
        sector,
        severity: sev,
        markerId: problem ? marker : undefined,
        details,
      });
      if (problem && !findings.has(marker)) {
        findings.add(marker);
        if (sev) failed[sev]++;
        else unknownSeverity++;
        const hashId = hash(marker);
        markers.push({
          id: marker,
          sector: sector ?? "UNMAPPED",
          severity: sev,
          x: 8 + (hashId % 82),
          y: sector ? 12 + ((hashId >>> 8) % 70) : 90,
          label: details.case_id ?? kind,
          timestamp: Date.parse(ts),
          active: false,
        });
      }
    }
  }
  const label = (set: Set<string>) =>
    set.size > 1 ? "mixed" : ([...set][0] ?? "unknown");
  return {
    markers: markers.slice(-300),
    events,
    severityCounts: failed,
    tested,
    stats: {
      monitoredSystems: runs.size,
      activeFailures: findings.size,
      unknownSeverity,
      runningExperiments: 0,
      activeInterventions: 0,
      fps: 0,
      latency: samples ? sum / samples : null,
      samples,
      errors,
      vulnerabilities,
      failures,
    },
    sourceLabel: summaryOnly
      ? "Summary only · read-only · rows unavailable"
      : [label(runs), label(modes), label(origins)].join(" · "),
  };
}
