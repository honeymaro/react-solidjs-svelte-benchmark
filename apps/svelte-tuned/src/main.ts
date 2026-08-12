import { mount, unmount as svelteUnmount, flushSync } from "svelte";
import * as core from "@bench/core";
import type { BenchApp, ItemState, S1Config } from "@bench/core";
import S1 from "./S1.svelte";
import { s1 } from "./s1.svelte.js";
import S2 from "./S2.svelte";
import { s2 as s2store } from "./s2.svelte.js";
import S3 from "./S3.svelte";
import S4 from "./S4.svelte";
import S5 from "./S5.svelte";
import S6 from "./S6.svelte";
import * as sc from "./scenarios.svelte.js";

let instance: Record<string, unknown> | null = null;

function host(): HTMLElement {
  const el = document.getElementById("root");
  if (el === null) throw new Error("#root missing");
  return el;
}

function unmount(): void {
  sc.s3.reset();
  sc.s4.reset();
  sc.s5.reset();
  sc.s6.reset();
  core.resetSentinel();
  if (instance !== null) {
    void svelteUnmount(instance);
    instance = null;
  }
  s1.reset();
  s2store.reset();
}

const app: BenchApp = {
  meta: { app: "svelte-tuned", framework: "svelte", variant: "tuned" },
  ready: Promise.resolve(),
  async settled(): Promise<void> {
    // Diagnostic only. Svelte flushes effects on a microtask, React schedules on a task and
    // Solid writes synchronously: three different shapes, which is why this never paces a
    // measured schedule and never forms a ratio.
    flushSync();
    await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
    await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
    await new Promise<void>((resolve) => setTimeout(resolve, 0));
  },
  counters: { read: core.readCounters, reset: core.resetCounters },
  mountRoot(): Element {
    return host();
  },
  sentinelNode(): Text | null {
    const el = document.getElementById("bench-sentinel");
    const first = el?.firstChild ?? null;
    return first !== null && first.nodeType === 3 ? (first as Text) : null;
  },
  s1: {
    mount(cfg: S1Config): void {
      unmount();
      instance = mount(S1, { target: host(), props: { cfg } }) as Record<string, unknown>;
      flushSync();
    },
    toggle(index: number, to: ItemState): void {
      s1.toggle(index, to);
    },
    toggleDiscard(index: number, to: ItemState): void {
      s1.toggleDiscard(index, to);
    },
    unmount,
  },
  s2: {
    mount(): void {
      unmount();
      instance = mount(S2, { target: host() }) as Record<string, unknown>;
      flushSync();
    },
    allocate(kind: "f32" | "plain"): void {
      s2store.allocate(kind);
    },
    put(mode: core.S2PutMode): void {
      s2store.put(mode);
      flushSync();
    },
    readBack: () => s2store.readBack(),
    raw: () => core.s2Raw()?.data ?? null,
    traverse: (fn: "A" | "B", n: number) => s2store.traverse(fn, n),
    draw: (): void => {
      const h = document.getElementById("s2-root");
      if (h === null) throw new Error("s2 not mounted");
      core.s2Draw(core.s2MakeCanvas(h), s2store.readBack(), core.S2_TRAVERSE_N);
      s2store.drawCount++;
    },
    drawCount: () => s2store.drawCount,
    unmount,
  },
  s3: {
    mount(rows: number): void {
      unmount();
      instance = mount(S3, { target: host(), props: { rows } }) as Record<string, unknown>;
      flushSync();
    },
    inputSelector: () => "#s3-input",
    renderedRowCount: () => document.querySelectorAll("#s3-list .row").length,
    setSubscribed: (on: boolean) => { sc.s3.subscribed = on; },
    unmount,
  },
  s4: {
    mount(mode: core.S4Mode): void {
      unmount();
      instance = mount(S4, { target: host(), props: { mode } }) as Record<string, unknown>;
      flushSync();
    },
    unmount,
    nodeCount: () => document.querySelectorAll("#s4-root .n").length,
    toggle(shown: boolean): void {
      sc.s4.shown = shown;
      flushSync();
    },
  },
  s5: {
    mount(count: number): void {
      unmount();
      instance = mount(S5, { target: host(), props: { count } }) as Record<string, unknown>;
      flushSync();
    },
    tick(frame: number, kind: core.S5Kind): void { sc.s5.tick(frame, kind); },
    unmount,
  },
  s6: {
    mount(): void {
      unmount();
      instance = mount(S6, { target: host() }) as Record<string, unknown>;
      flushSync();
    },
    bump(value: number): void { sc.s6.bump(value); flushSync(); },
    unmount,
  },
  s7: {
    mount(): void { app.s4.mount("spread"); },
    cycle(): void {
      sc.s4.shown = false;
      flushSync();
      sc.s4.shown = true;
      flushSync();
    },
    installSentinel(): void {
      const el = document.getElementById("s4-root");
      if (el !== null) core.installSentinel(el);
    },
    dropSentinel(): void {
      const el = document.getElementById("s4-root");
      if (el !== null) core.dropSentinelHostRef(el);
      sc.s4.shown = false;
      flushSync();
    },
    probeSentinelCollected: () => core.sentinelCollected(),
    probeSentinelFinalized: () => core.sentinelFinalized(),
    unmount,
  },
};

declare global {
  interface Window {
    __BENCH_APP__: BenchApp;
    __BENCH_CORE__: typeof core;
  }
}

window.__BENCH_APP__ = app;
window.__BENCH_CORE__ = core;
