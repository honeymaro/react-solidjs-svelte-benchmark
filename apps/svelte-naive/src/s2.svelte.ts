import * as core from "@bench/core";

/**
 * svelte-naive, S2: the buffer goes into Svelte's DEFAULT deep-reactive container, `$state`.
 * Whether the proxy wraps a typed array is the measured question; the harness compares the
 * state-read reference against the original with five independent probes.
 */
class S2Store {
  v = $state<unknown>(null);
  mode: core.S2PutMode = "bare";
  drawCount = 0;

  allocate(kind: core.S2Kind): void {
    core.s2Allocate(kind);
  }

  put(mode: core.S2PutMode): void {
    this.mode = mode;
    this.v = core.s2Value(mode);
  }

  readBack(): unknown {
    return core.s2Unwrap(this.v, this.mode);
  }

  traverse(fn: "A" | "B", n: number): number {
    return core.s2Traverse(this.readBack(), fn, n);
  }

  reset(): void {
    this.v = null;
    this.drawCount = 0;
    core.s2Release();
  }
}

export const s2 = new S2Store();
