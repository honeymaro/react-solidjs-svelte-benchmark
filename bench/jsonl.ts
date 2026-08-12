import { appendFileSync, mkdirSync } from "node:fs";
import { dirname, resolve } from "node:path";

const RESULTS = resolve(import.meta.dirname, "results", "runs.jsonl");

/** One line per run, appended. Never rewritten. */
export function appendRow(row: Record<string, unknown>): void {
  mkdirSync(dirname(RESULTS), { recursive: true });
  appendFileSync(RESULTS, JSON.stringify(row) + "\n", "utf8");
}

export function resultsPath(): string {
  return RESULTS;
}
