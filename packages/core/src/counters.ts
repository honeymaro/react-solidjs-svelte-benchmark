// Shared counter registry. Every app increments the same code, so counts are
// comparable. Rule 5-2: counts do not wobble, so they carry the comparison that
// time cannot.
//
// The L0 (time) build must execute no increment at all. That is enforced two ways:
//   1. core hot paths guard their increments with `if (__BENCH_LEVEL__ >= 1)`, which
//      Rolldown eliminates when the define is 0, taking the metric-name string with it;
//   2. app-side increments go through `count`, which is a no-op function in L0, and
//      every L0 run asserts that `readCounters()` is empty.

const store: Record<string, number> = Object.create(null) as Record<string, number>;

export function bump(name: string, by = 1): void {
  store[name] = (store[name] ?? 0) + by;
}

function noop(_name: string, _by?: number): void {
  /* L0: increments are not executed */
}

/** App-facing increment. A no-op function reference in the L0 build. */
export const count: (name: string, by?: number) => void = __BENCH_LEVEL__ >= 1 ? bump : noop;

export function readCounters(): Record<string, number> {
  return { ...store };
}

export function resetCounters(): void {
  for (const key of Object.keys(store)) delete store[key];
}

/** True in the count build. Apps must not branch on this for anything observable. */
export const COUNTING: boolean = __BENCH_LEVEL__ >= 1;
