import type { VisualizerDataset } from "../types";
import { readRecords } from "./metrics";
export type TinmanEventRecord = Record<string, unknown>;
const history = new WeakMap<VisualizerDataset, TinmanEventRecord[]>();
export function applyTinmanEventRecord(
  prev: VisualizerDataset,
  record: TinmanEventRecord,
) {
  const rows = [...(history.get(prev) ?? []), record];
  const next = readRecords(rows);
  if (next.events.length === prev.events.length && history.has(prev))
    return prev;
  history.set(next, rows);
  return next;
}
