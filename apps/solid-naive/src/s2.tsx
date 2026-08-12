import { createEffect, onMount } from "solid-js";
import { createStore } from "solid-js/store";
import * as core from "@bench/core";

// solid-naive, S2: the buffer goes into Solid's DEFAULT deep-reactive container, createStore.
// Whether the store proxies a typed array is the measured question, not an assumption; the
// harness compares the state-read reference against the original with five independent probes,
// including `readBack().buffer === raw.buffer`, which is the one that detects a copy.

let setStore: ((update: { v: unknown }) => void) | null = null;
let readStore: (() => unknown) | null = null;
let mode: core.S2PutMode = "bare";
let drawCount = 0;
let host: HTMLDivElement | undefined;

function S2Root() {
  const [store, setter] = createStore<{ v: unknown }>({ v: null });
  setStore = (update) => setter(update);
  readStore = () => store.v;

  onMount(() => {
    createEffect(() => {
      const value = store.v;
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
    setStore = null;
    readStore = null;
    drawCount = 0;
    core.s2Release();
  },
  allocate(kind: core.S2Kind): void {
    core.s2Allocate(kind);
  },
  put(putMode: core.S2PutMode): void {
    if (setStore === null) throw new Error("s2 not mounted");
    mode = putMode;
    setStore({ v: core.s2Value(putMode) });
  },
  readBack(): unknown {
    return core.s2Unwrap(readStore === null ? null : readStore(), mode);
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
