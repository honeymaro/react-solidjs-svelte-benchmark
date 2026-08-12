import { bump } from "./counters.js";
import type { Item } from "./items.js";

/**
 * The single shared derivation. Every app calls exactly this function, so the
 * derivation itself is not a variable between apps - only where and how often it runs.
 *
 * `filterCalls` per action is design-determined (30 for the duplicated-derivation
 * variant, 1 for the shared one, on every framework). It is reported because the
 * requirements ask for it, and a deviation from the intended shape raises an anomaly
 * flag rather than failing the run: whether a shared memo recomputes exactly once per
 * invalidation is a runtime property worth reporting.
 */
export function filterReady(items: readonly Item[]): Item[] {
  if (__BENCH_LEVEL__ >= 1) bump("filterCalls");
  const out: Item[] = [];
  for (let i = 0; i < items.length; i++) {
    const item = items[i]!;
    if (__BENCH_LEVEL__ >= 1) bump("predicateCalls");
    if (item.state === "ready") out.push(item);
  }
  return out;
}

/** The projection each consumer reads. Two sub-modes, never mixed in one run. */
export type ReadMode = "length" | "stable";

export function project(ready: readonly Item[], read: ReadMode): string {
  if (read === "length") return String(ready.length);
  const first = ready[0];
  return first === undefined ? "none" : String(first.id);
}
