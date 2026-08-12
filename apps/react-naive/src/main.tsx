import { createRoot, type Root } from "react-dom/client";
import { flushSync } from "react-dom";
import * as core from "@bench/core";
import type { BenchApp, ItemState, S1Config } from "@bench/core";
import { S1Root, toggle as s1Toggle, toggleDiscard as s1ToggleDiscard } from "./s1.js";
import * as s2mod from "./s2.js";
import * as sc from "./scenarios.js";

// StrictMode is deliberately off: in development it double-invokes effects, so a passing
// S6 implementation would report create === 2. Production builds do not double-invoke.

let root: Root | null = null;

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
  s2mod.s2.reset();
  if (root !== null) {
    root.unmount();
    root = null;
  }
}

const app: BenchApp = {
  meta: { app: "react-naive", framework: "react", variant: "naive" },
  ready: Promise.resolve(),
  async settled(): Promise<void> {
    // Diagnostic only. Never paces a measured schedule: pacing with a per-framework
    // asymmetric signal would make the stimulus itself differ per app.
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
      root = createRoot(host());
      flushSync(() => {
        root!.render(<S1Root cfg={cfg} />);
      });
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
      root = createRoot(host());
      flushSync(() => {
        root!.render(<s2mod.s2.Root />);
      });
    },
    allocate(kind: "f32" | "plain"): void {
      s2mod.s2.allocate(kind);
    },
    put(mode: core.S2PutMode): void {
      s2mod.s2.put(mode);
      flushSync(() => {});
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
      root = createRoot(host());
      flushSync(() => { root!.render(<sc.scenarios.S3Root rows={rows} />); });
    },
    inputSelector: () => "#s3-input",
    renderedRowCount: () => sc.scenarios.s3.rowCount(),
    setSubscribed: (on: boolean) => sc.scenarios.s3.setSubscribed(on),
    unmount,
  },
  s4: {
    mount(mode: core.S4Mode): void {
      unmount();
      root = createRoot(host());
      flushSync(() => { root!.render(<sc.scenarios.S4Host mode={mode} />); });
    },
    unmount,
    nodeCount: () => sc.scenarios.s4.nodeCount(),
    toggle(shown: boolean): void {
      flushSync(() => {
        sc.scenarios.s4.toggle(shown);
      });
    },
  },
  s5: {
    mount(count: number): void {
      unmount();
      root = createRoot(host());
      const Comp = sc.VARIANT === "tuned" ? sc.scenarios.S5Tuned : sc.scenarios.S5Naive;
      flushSync(() => { root!.render(<Comp count={count} />); });
    },
    tick(frame: number, kind: core.S5Kind): void { sc.scenarios.s5.tick(frame, kind); },
    unmount,
  },
  s6: {
    mount(): void {
      unmount();
      root = createRoot(host());
      flushSync(() => { root!.render(<sc.scenarios.S6Root />); });
    },
    bump(value: number): void {
      flushSync(() => {
        sc.scenarios.s6.bump(value);
      });
    },
    unmount,
  },
  s7: {
    mount(): void { app.s4.mount("spread"); },
    cycle(): void {
      flushSync(() => {
        sc.scenarios.s4.toggle(false);
      });
      flushSync(() => {
        sc.scenarios.s4.toggle(true);
      });
    },
    installSentinel(): void {
      const el = document.getElementById("s4-root");
      if (el !== null) core.installSentinel(el);
    },
    dropSentinel(): void {
      const el = document.getElementById("s4-root");
      if (el !== null) core.dropSentinelHostRef(el);
      flushSync(() => {
        sc.scenarios.s4.toggle(false);
      });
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
// The harness reaches core directly for framework-agnostic work: planning the action
// indices, hashing the DOM shape, counting nodes. Every app exposes the same module, so
// the driving code stays identical across apps.
window.__BENCH_CORE__ = core;
