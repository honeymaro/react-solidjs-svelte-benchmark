import { bump } from "./counters.js";
import { SEED } from "./constants.js";
import { mulberry32 } from "./rng.js";

export type ItemState = "idle" | "ready";

/** The item shape the requirements specify: { id, name, state }. */
export interface Item {
  readonly id: number;
  readonly name: string;
  readonly state: ItemState;
}

/**
 * `counted` installs three shared accessors over `_id`/`_name`/`_state`, so every
 * read that reaches the item object is tallied. `plain` uses data properties.
 *
 * Why two shapes: Solid's store `wrap` rebinds every enumerable own getter per item,
 * which puts the items in dictionary mode and replaces the shared getter with 18,000
 * bound functions (measured: 30.4 ns -> 874.8 ns per read). Accessor-based counting is
 * therefore viable only in the shallow container. The deep container uses `plain`, and
 * `itemAccessorCalls` is reported N/A there.
 */
export type ItemShape = "counted" | "plain";

interface RawItem {
  _id: number;
  _name: string;
  _state: ItemState;
}

// One shared getter function object per property. Object-literal getters put the item
// in dictionary mode; a fresh closure per item creates 18,000 hidden classes. Only this
// form keeps a single map across all items.
function getId(this: RawItem): number {
  if (__BENCH_LEVEL__ >= 1) bump("itemAccessorCalls");
  return this._id;
}
function getName(this: RawItem): string {
  if (__BENCH_LEVEL__ >= 1) bump("itemAccessorCalls");
  return this._name;
}
function getState(this: RawItem): ItemState {
  if (__BENCH_LEVEL__ >= 1) bump("itemAccessorCalls");
  return this._state;
}

const idDesc: PropertyDescriptor = { get: getId, enumerable: true, configurable: true };
const nameDesc: PropertyDescriptor = { get: getName, enumerable: true, configurable: true };
const stateDesc: PropertyDescriptor = { get: getState, enumerable: true, configurable: true };

export function makeItem(id: number, name: string, state: ItemState, shape: ItemShape): Item {
  if (shape === "plain") {
    return { id, name, state };
  }
  // Property creation order is identical for every item, so all items share one map.
  const raw: RawItem = { _id: id, _name: name, _state: state };
  Object.defineProperty(raw, "id", idDesc);
  Object.defineProperty(raw, "name", nameDesc);
  Object.defineProperty(raw, "state", stateDesc);
  return raw as unknown as Item;
}

/**
 * Returns a FRESH array on every call. Solid's `wrap` mutates the raw items it
 * proxies, so a shared or cached item array poisons every later measurement.
 */
export function makeItems(n: number, readyFraction: number, shape: ItemShape): Item[] {
  const rand = mulberry32(SEED);
  const out: Item[] = new Array<Item>(n);
  for (let i = 0; i < n; i++) {
    const state: ItemState = rand() < readyFraction ? "ready" : "idle";
    out[i] = makeItem(i, `item-${i}`, state, shape);
  }
  return out;
}

/** Reads `_state` without going through the counted accessor, for harness assertions. */
export function rawState(item: Item): ItemState {
  const raw = item as unknown as RawItem;
  return raw._state !== undefined ? raw._state : item.state;
}
