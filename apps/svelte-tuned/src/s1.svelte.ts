import * as core from "@bench/core";
import type { Item, ItemState, S1Config } from "@bench/core";

/**
 * svelte-tuned, S1: the shared-derivation variant, pinned to the one construct that works.
 *
 * NOT a bare exported `$derived`: that is the compiler error `derived_invalid_export`.
 * NOT a plain getter: a getter is not memoized, so 30 consumers would make 30 filter calls
 * and this would silently be the naive variant.
 * NOT an unowned module-level derived: those revalidate by walking dependency versions on
 * every read rather than being marked dirty through the graph, which is a different cost
 * profile from the owned case.
 *
 * A class instance with `$derived` fields is the documented form and is owned by the
 * component that reads it.
 */
class S1Store {
  items = $state.raw<readonly Item[]>([]);
  read: core.ReadMode = "length";
  shape: core.ItemShape = "counted";
  private key = "";

  /** The ONE derivation, shared by every consumer. */
  ready = $derived(core.filterReady(this.items));
  projected = $derived(core.project(this.ready, this.read));

  init(cfg: S1Config): void {
    const key = `${cfg.items}:${cfg.readyFraction}:${cfg.shape}:${cfg.consumers}:${cfg.read}`;
    if (this.key === key) return;
    this.key = key;
    this.read = cfg.read;
    this.shape = cfg.shape;
    this.items = core.makeItems(cfg.items, cfg.readyFraction, cfg.shape);
  }

  toggle(index: number, to: ItemState): void {
    this.items = core.toggleShallow(this.items, index, to, this.shape);
  }

  toggleDiscard(index: number, to: ItemState): void {
    const next = core.toggleShallow(this.items, index, to, this.shape);
    if (next.length !== this.items.length) throw new Error("toggleDiscard: length changed");
  }

  reset(): void {
    this.key = "";
    this.items = [];
  }
}

export const s1 = new S1Store();
