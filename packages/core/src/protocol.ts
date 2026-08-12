import type { ItemShape, ItemState } from "./items.js";
import type { ReadMode } from "./derive.js";

export type Framework = "react" | "solid" | "svelte";
export type Variant = "naive" | "tuned";
export type Container = "shallow" | "deep";

export interface S1Config {
  readonly consumers: number;
  readonly items: number;
  readonly readyFraction: number;
  readonly container: Container;
  readonly read: ReadMode;
  readonly shape: ItemShape;
}

export type S2PutMode = "bare" | "nested" | "plain" | "sentinel";
export type S4Mode = "spread" | "dynamic" | "static";
export type S5Kind = "update" | "empty" | "plainVars";

/**
 * Every app exposes exactly this object, so the driving code in bench/*.spec.ts contains
 * no framework-specific code and is provably identical across all six apps.
 */
export interface BenchApp {
  readonly meta: { app: string; framework: Framework; variant: Variant };
  ready: Promise<void>;
  /** Diagnostic only. Never paces a measured schedule and never forms a ratio. */
  settled(): Promise<void>;
  counters: { read(): Record<string, number>; reset(): void };
  mountRoot(): Element;
  /** Both latency co-primaries observe this one text node. */
  sentinelNode(): Text | null;
  s1: {
    mount(cfg: S1Config): void;
    toggle(index: number, to: ItemState): void;
    /**
     * Calls the mandated core toggle and discards the result without notifying the
     * framework: the `toggle-only` control, which reports the framework-independent
     * per-action floor (an 18,000-element slice plus one rebuilt item).
     */
    toggleDiscard(index: number, to: ItemState): void;
    unmount(): void;
  };
  s2: {
    mount(): void;
    allocate(kind: "f32" | "plain"): void;
    /**
     * Puts the payload into this app's container. The `naive` variant uses the framework's
     * default deep-reactive container; the `tuned` variant uses the documented escape hatch.
     */
    put(mode: S2PutMode): void;
    /** The reference read back OUT of the container, which is what the probes compare. */
    readBack(): unknown;
    raw(): unknown;
    traverse(fn: "A" | "B", n: number): number;
    draw(): void;
    drawCount(): number;
    unmount(): void;
  };
  s3: {
    mount(rows: number): void;
    inputSelector(): string;
    renderedRowCount(): number;
    /** off = the S3 control: the same keystrokes, written to a non-reactive variable. */
    setSubscribed(on: boolean): void;
    unmount(): void;
  };
  s4: {
    mount(mode: S4Mode): void;
    unmount(): void;
    nodeCount(): number;
    /**
     * Show or hide the subtree as one committed phase, so the harness can sample the node
     * count in the trough. A combined off-then-on cycle only ever exposes the peak.
     */
    toggle(shown: boolean): void;
  };
  s5: {
    mount(count: number): void;
    tick(frame: number, kind: S5Kind): void;
    unmount(): void;
  };
  s6: { mount(): void; bump(value: number): void; unmount(): void };
  s7: {
    mount(): void;
    cycle(): void;
    installSentinel(): void;
    dropSentinel(): void;
    probeSentinelCollected(): boolean;
    probeSentinelFinalized(): boolean;
    unmount(): void;
  };
}
