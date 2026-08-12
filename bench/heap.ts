import type { CDPSession } from "@playwright/test";

/**
 * The ONE CDP heap utility (deliverable 4). Five sequential collections, never
 * Promise.all: one pass leaves what the next would reclaim.
 *
 * All four fields are returned because the one the first revision discarded is the one
 * S2 needs. `usedSize` is JS objects only; a Float32Array's 20 MB backing store lives in
 * `backingStorageSize` (measured: f32(5e6) moves backingStorageSize +20,000,005 and
 * usedSize +556), a plain Array<number> moves `usedSize` instead, and DOM nodes live in
 * Blink's Oilpan heap reported as `embedderHeapUsedSize`.
 *
 * performance.memory is never read: it is a cached bucket sample that does not respond to
 * forced collection, and the page-side ban makes any access throw.
 */
export interface HeapSample {
  usedSize: number;
  totalSize: number;
  embedderHeapUsedSize: number;
  backingStorageSize: number;
}

export async function heapSample(client: CDPSession): Promise<HeapSample> {
  for (let pass = 0; pass < 5; pass++) {
    await client.send("HeapProfiler.collectGarbage");
  }
  const r = (await client.send("Runtime.getHeapUsage")) as unknown as HeapSample;
  return {
    usedSize: r.usedSize,
    totalSize: r.totalSize,
    embedderHeapUsedSize: r.embedderHeapUsedSize,
    backingStorageSize: r.backingStorageSize,
  };
}

/** The between-run washout uses the same five-pass collection, not one. */
export async function collectOnly(client: CDPSession): Promise<void> {
  for (let pass = 0; pass < 5; pass++) {
    await client.send("HeapProfiler.collectGarbage");
  }
}
