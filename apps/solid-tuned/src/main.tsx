import { render } from "solid-js/web";
import * as core from "@bench/core";
import type { BenchApp, ItemState, S1Config } from "@bench/core";
import { S1Root, toggle as s1Toggle, toggleDiscard as s1ToggleDiscard, reset } from "./s1.jsx";
import * as s2mod from "./s2.jsx";
import * as sc from "./scenarios.jsx";

let dispose: (() => void) | null = null;

function host(): HTMLElement {
  const el = document.getElementById("root");
  if (el === null) throw new Error("#root missing");
  return el;
}

function unmount(): void {
  sc.scenarios.s3.reset();
  sc.scenarios.s4.reset();
  sc.scenarios.s5.reset();
  sc.scenarios.s6.reset();
  core.resetSentinel();
  if (dispose !== null) {
    dispose();
    dispose = null;
  }
  reset();
  s2mod.s2.reset();
}

const app: BenchApp = {
  meta: { app: "solid-tuned", framework: "solid", variant: "tuned" },
  ready: Promise.resolve(),
  async settled(): Promise<void> {
    // Diagnostic only. Solid writes synchronously inside the setter, so this is nearly a
    // no-op here while it is load-bearing for React; that asymmetry is exactly why it never
    // paces a measured schedule and never forms a ratio.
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
      dispose = render(() => <S1Root cfg={cfg} />, host());
    },
    toggle(index: number, to: ItemState): void {
      s1Toggle(index, to);
    },
    toggleDiscard(index: number, to: ItemState): void {
      s1ToggleDiscard(index, to);
    },
    unmount,
  },
  s2: {
    mount(): void {
      unmount();
      dispose = render(() => <s2mod.s2.Root />, host());
    },
    allocate(kind: "f32" | "plain"): void {
      s2mod.s2.allocate(kind);
    },
    put(mode: core.S2PutMode): void {
      s2mod.s2.put(mode);
    },
    readBack: () => s2mod.s2.readBack(),
    raw: () => core.s2Raw()?.data ?? null,
    traverse: (fn: "A" | "B", n: number) => s2mod.s2.traverse(fn, n),
    draw: () => s2mod.s2.draw(),
    drawCount: () => s2mod.s2.drawCount(),
    unmount,
  },
  s3: {
    mount(rows: number): void {
      unmount();
      dispose = render(() => <sc.scenarios.S3Root rows={rows} />, host());
    },
    inputSelector: () => "#s3-input",
    renderedRowCount: () => sc.scenarios.s3.rowCount(),
    setSubscribed: (on: boolean) => sc.scenarios.s3.setSubscribed(on),
    unmount,
  },
  s4: {
    mount(mode: core.S4Mode): void {
      unmount();
      dispose = render(() => <sc.scenarios.S4Host mode={mode} />, host());
    },
    unmount,
    nodeCount: () => sc.scenarios.s4.nodeCount(),
    toggle(shown: boolean): void {
      sc.scenarios.s4.toggle(shown);
    },
  },
  s5: {
    mount(count: number): void {
      unmount();
      dispose = render(() => <sc.scenarios.S5Root count={count} />, host());
    },
    tick(frame: number, kind: core.S5Kind): void { sc.scenarios.s5.tick(frame, kind); },
    unmount,
  },
  s6: {
    mount(): void {
      unmount();
      dispose = render(() => <sc.scenarios.S6Root />, host());
    },
    bump(value: number): void { sc.scenarios.s6.bump(value); },
    unmount,
  },
  s7: {
    mount(): void { app.s4.mount("spread"); },
    cycle(): void {
      sc.scenarios.s4.toggle(false);
      sc.scenarios.s4.toggle(true);
    },
    installSentinel(): void {
      const el = document.getElementById("s4-root");
      if (el !== null) core.installSentinel(el);
    },
    dropSentinel(): void {
      const el = document.getElementById("s4-root");
      if (el !== null) core.dropSentinelHostRef(el);
      sc.scenarios.s4.toggle(false);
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
