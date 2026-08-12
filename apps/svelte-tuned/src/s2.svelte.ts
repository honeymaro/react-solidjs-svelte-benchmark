import * as core from "@bench/core";

/**
 * svelte-tuned, S2: the documented Svelte escape hatch, `$state.raw`. A raw state field stores
 * its value by reference and is never proxied, so the buffer passes through the reactivity layer
 * untouched. Same scenario as svelte-naive; the only difference is the container.
 */
class S2Store {
  v = $state.raw<unknown>(null);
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
