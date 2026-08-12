import { createEffect, createSignal, onMount, type Accessor, type Setter } from "solid-js";
import * as core from "@bench/core";

// solid-tuned, S2: the documented Solid escape hatch - createSignal holding the raw payload
// rather than createStore. A signal stores its value by reference and never proxies it, so the
// buffer passes through the reactivity layer untouched. Same scenario as solid-naive; the only
// difference is the container.

let read: Accessor<unknown> | null = null;
let write: Setter<unknown> | null = null;
let mode: core.S2PutMode = "bare";
let drawCount = 0;
let host: HTMLDivElement | undefined;

function S2Root() {
  const [get, set] = createSignal<unknown>(null, { equals: false });
  read = get;
  write = set;

  onMount(() => {
    createEffect(() => {
      const value = get();
      if (host === undefined || value === null) return;
      const target = core.s2Unwrap(value, mode);
      if (typeof target === "number") return; // sentinel put: nothing to draw
      core.s2Draw(core.s2MakeCanvas(host), target, core.S2_TRAVERSE_N);
      drawCount++;
    });
  });

  return <div id="s2-root" ref={host} />;
}

export const s2 = {
  Root: S2Root,
  reset(): void {
    read = null;
    write = null;
    drawCount = 0;
    core.s2Release();
  },
  allocate(kind: core.S2Kind): void {
    core.s2Allocate(kind);
  },
  put(putMode: core.S2PutMode): void {
    if (write === null) throw new Error("s2 not mounted");
    mode = putMode;
    write(() => core.s2Value(putMode));
  },
  readBack(): unknown {
    return core.s2Unwrap(read === null ? null : read(), mode);
  },
  traverse(fn: "A" | "B", n: number): number {
    return core.s2Traverse(this.readBack(), fn, n);
  },
  draw(): void {
    if (host === undefined) throw new Error("s2 not mounted");
    core.s2Draw(core.s2MakeCanvas(host), this.readBack(), core.S2_TRAVERSE_N);
    drawCount++;
  },
  drawCount(): number {
    return drawCount;
  },
};
