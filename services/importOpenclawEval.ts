import { readRecords } from "./metrics";
export function importOpenclawEvalJson(payload: unknown) {
  return readRecords([payload as Record<string, unknown>]);
}
