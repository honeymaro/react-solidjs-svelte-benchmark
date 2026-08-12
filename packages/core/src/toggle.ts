import { makeItem, rawState, type Item, type ItemShape, type ItemState } from "./items.js";

/**
 * The single mandated shallow toggle. A shallow container admits at least three
 * inequivalent strategies (mutate + slice, map with a cloned item, mutate + version
 * counter) that differ by tens of thousands of operations and by whether the derived
 * list keeps element identity. Putting it here removes that as a variable.
 *
 * The clone is rebuilt with `makeItem`, NOT spread: an object spread copies an accessor
 * by value, so `{ ...item }` would carry a stale `state` as a data property, the derived
 * list would never change, and S1-length would silently degenerate into S1-stable.
 * Measured in Chromium 151 + React 19: the spread version produced writeCount=0 and a
 * derived length that never moved.
 */
export function toggleShallow(
  items: readonly Item[],
  index: number,
  to: ItemState,
  shape: ItemShape,
): Item[] {
  const next = items.slice();
  const prev = items[index]!;
  next[index] = makeItem(prev.id, prev.name, to, shape);
  return next;
}

/** The deep-container write target: exactly one property assignment at one path. */
export interface DeepTogglePath {
  readonly index: number;
  readonly key: "state";
  readonly to: ItemState;
}

export function deepTogglePath(index: number, to: ItemState): DeepTogglePath {
  return { index, key: "state", to };
}

/**
 * Deterministic action indices. Ten distinct indices per run, all holding the source
 * state, so every action is a genuine state change of a different item. Toggling one
 * index back and forth would oscillate the derived length, which is the one regime where
 * no framework can short-circuit, and would fold a large framework-asymmetric warm-up
 * into the median.
 */
export interface ActionPlan {
  readonly warmup: readonly number[];
  readonly measured: readonly number[];
  readonly to: ItemState;
}

export function planActions(
  items: readonly Item[],
  direction: "toReady" | "toIdle",
  measuredCount: number,
  warmupCount: number,
  read: "length" | "stable",
): ActionPlan {
  const to: ItemState = direction === "toReady" ? "ready" : "idle";
  const from: ItemState = direction === "toReady" ? "idle" : "ready";

  let firstReady = -1;
  for (let i = 0; i < items.length; i++) {
    if (rawState(items[i]!) === "ready") {
      firstReady = i;
      break;
    }
  }

  // Collect every eligible index first, then pick evenly across that list. Sampling the
  // array with a fixed stride finds too few candidates when the source state is the
  // minority one (readyFraction 0.1 leaves ~1,800 "ready" items in 18,000).
  const eligible: number[] = [];
  for (let i = 0; i < items.length; i++) {
    if (rawState(items[i]!) !== from) continue;
    // In `stable` mode the projected value must provably not change, so every index has to
    // sit after the first ready item.
    if (read === "stable" && direction === "toReady" && i <= firstReady) continue;
    eligible.push(i);
  }

  const need = measuredCount + warmupCount;
  if (eligible.length < need) {
    throw new Error(
      `planActions: only ${eligible.length} of ${need} indices hold state "${from}"` +
        ` (direction=${direction}, read=${read}, items=${items.length})`,
    );
  }

  const picked: number[] = [];
  const step = eligible.length / need;
  for (let k = 0; k < need; k++) {
    picked.push(eligible[Math.floor(k * step)]!);
  }
  return {
    warmup: picked.slice(0, warmupCount),
    measured: picked.slice(warmupCount, warmupCount + measuredCount),
    to,
  };
}
