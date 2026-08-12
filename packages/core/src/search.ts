import { bump } from "./counters.js";
import type { Item } from "./items.js";

/** S3 filter. Shared so the filtering algorithm is not a variable between apps. */
export function filterByQuery(items: readonly Item[], query: string): Item[] {
  if (__BENCH_LEVEL__ >= 1) bump("searchCalls");
  if (query === "") return items.slice();
  const out: Item[] = [];
  for (let i = 0; i < items.length; i++) {
    const item = items[i]!;
    if (__BENCH_LEVEL__ >= 1) bump("searchPredicateCalls");
    if (item.name.includes(query)) out.push(item);
  }
  return out;
}
