import * as core from "@bench/core";
import type { Item, ItemState, S1Config } from "@bench/core";

/**
 * The shallow container for Svelte: `$state.raw`, not `$state`. `$state` is a deep proxy,
 * which is the deep-container axis (measured separately as its own labelled line); using it
 * here would make S1 measure deep-proxy element-read cost and report it as fan-out cost.
 *
 * A class field is used because a bare exported `$derived` or `$state` binding cannot be
 * exported from a module and keep its reactivity.
 */
class S1Store {
  items = $state.raw<readonly Item[]>([]);
  shape: core.ItemShape = "counted";
  private key = "";

  init(cfg: S1Config): void {
    const key = `${cfg.items}:${cfg.readyFraction}:${cfg.shape}:${cfg.consumers}`;
    if (this.key === key) return;
    this.key = key;
    this.shape = cfg.shape;
    // A fresh array on every mount: Solid's wrap mutates the items it proxies, so the whole
    // benchmark builds items per app and per pass rather than sharing one array.
    this.items = core.makeItems(cfg.items, cfg.readyFraction, cfg.shape);
  }

  toggle(index: number, to: ItemState): void {
    this.items = core.toggleShallow(this.items, index, to, this.shape);
  }

  /** The toggle-only control: the mandated core toggle, result discarded. */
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
