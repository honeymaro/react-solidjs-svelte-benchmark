import * as core from "@bench/core";
import type { Item, ItemState, S1Config, ReadMode } from "@bench/core";

/**
 * react-tuned's shared derivation, in a hand-written external store consumed with
 * useSyncExternalStore. No external state-management library: that is banned repo-wide and
 * enforced by scripts/check.mjs.
 *
 * Why useSyncExternalStore rather than useMemo plus split contexts: it is a built-in React
 * API and the idiomatic React route to fine-grained subscription, so excluding it would
 * systematically cap React's ceiling and thereby bias the naive-vs-tuned comparison, which
 * is the benchmark's primary output. The cost is complexity, which the report records
 * alongside the numbers rather than hiding.
 *
 * getSnapshot returns a PRIMITIVE (the projected string). useSyncExternalStore has no
 * selector parameter, and a getSnapshot that allocates trips React's "the result of
 * getSnapshot should be cached" loop; returning the already-computed projection avoids both
 * a caching wrapper and any risk of the derivation running per consumer, which would
 * silently turn this variant back into the naive one.
 */
class SharedStore {
  private items: readonly Item[] = [];
  private ready: readonly Item[] = [];
  private snapshot = "";
  private read: ReadMode = "length";
  private shape: core.ItemShape = "counted";
  private readonly listeners = new Set<() => void>();

  init(cfg: S1Config): void {
    this.read = cfg.read;
    this.shape = cfg.shape;
    this.items = core.makeItems(cfg.items, cfg.readyFraction, cfg.shape);
    this.recompute();
  }

  /** The ONE derivation run per invalidation, shared by every consumer. */
  private recompute(): void {
    this.ready = core.filterReady(this.items);
    this.snapshot = core.project(this.ready, this.read);
  }

  toggle(index: number, to: ItemState): void {
    this.items = core.toggleShallow(this.items, index, to, this.shape);
    this.recompute();
    for (const listener of this.listeners) listener();
  }

  /** The toggle-only control: the mandated core toggle, result discarded. */
  toggleDiscard(index: number, to: ItemState): void {
    const next = core.toggleShallow(this.items, index, to, this.shape);
    if (next.length !== this.items.length) throw new Error("toggleDiscard: length changed");
  }

  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  // React calls getSnapshot more than once per update per component (a render-phase read
  // plus the post-commit tearing check), hence the counter: without it those extra calls
  // would be folded invisibly into React's time.
  readonly getSnapshot = (): string => {
    core.count("getSnapshotCalls");
    return this.snapshot;
  };

  reset(): void {
    this.listeners.clear();
    this.items = [];
    this.ready = [];
    this.snapshot = "";
  }
}

export const store = new SharedStore();
