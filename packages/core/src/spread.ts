import { S4_ATTRS } from "./constants.js";

/**
 * Exactly four `data-*` string attributes per node, so no framework's `class`, `style`,
 * or `id` special-casing is in play. S4 measures three sub-modes over these same four
 * fields: `spread` (`{...bag}`), `dynamic` (four individual bindings), and `static`
 * (four compile-time constants).
 */
export interface SpreadBag {
  readonly "data-a": string;
  readonly "data-b": string;
  readonly "data-c": string;
  readonly "data-d": string;
}

export function spreadBag(i: number): SpreadBag {
  return {
    "data-a": `a${i}`,
    "data-b": `b${i}`,
    "data-c": `c${i}`,
    "data-d": `d${i}`,
  };
}

export const STATIC_BAG: SpreadBag = {
  "data-a": "a",
  "data-b": "b",
  "data-c": "c",
  "data-d": "d",
};

export const SPREAD_ATTR_COUNT = S4_ATTRS;
