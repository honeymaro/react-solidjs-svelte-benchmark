import { createSignal, type Accessor, type Setter } from "solid-js";
import * as core from "@bench/core";
import type { Item, ItemState, S1Config } from "@bench/core";

// solid-naive, S1: the duplicated-derivation variant. Items live in a SHALLOW container
// (createSignal over the array, with a fresh array identity per toggle) so all three
// frameworks traverse plain objects and the fan-out cost comes from coarse container
// invalidation rather than from deep-proxy element reads, which is S2's question.
//
// The derivation call sits INSIDE the JSX expression on purpose. The same call in the
// component body would run once and never again, giving 0 recomputations per toggle, so
// placement alone decides the count; check.mjs verifies the call site and the runtime
// filterCalls assertion catches a wrong landing.

let items: Accessor<readonly Item[]> = () => [];
let setItems: Setter<readonly Item[]> | null = null;
let shape: core.ItemShape = "counted";

function consumerValue(read: core.ReadMode): string {
  core.count("consumerUpdates");
  return core.project(core.filterReady(items()), read);
}

function Consumer(props: { index: number; read: core.ReadMode }) {
  // Solid component bodies run exactly once, so there is no per-update component
  // re-execution to count here: componentRenders is N/A for this framework and the report
  // prints it as such rather than as 0.
  return (
    <span class="c" id={props.index === 0 ? "bench-sentinel" : undefined}>
      {consumerValue(props.read)}
    </span>
  );
}

export function S1Root(props: { cfg: S1Config }) {
  const [get, set] = createSignal<readonly Item[]>(
    core.makeItems(props.cfg.items, props.cfg.readyFraction, props.cfg.shape),
  );
  items = get;
  setItems = set;
  shape = props.cfg.shape;

  const consumers: number[] = [];
  for (let i = 0; i < props.cfg.consumers; i++) consumers.push(i);

  return (
    <div id="s1-root">
      {consumers.map((i) => (
        <Consumer index={i} read={props.cfg.read} />
      ))}
    </div>
  );
}

export function toggle(index: number, to: ItemState): void {
  if (setItems === null) throw new Error("s1 not mounted");
  setItems(core.toggleShallow(items(), index, to, shape));
}

/** The toggle-only control: the mandated core toggle, result discarded. */
export function toggleDiscard(index: number, to: ItemState): void {
  const next = core.toggleShallow(items(), index, to, shape);
  if (next.length !== items().length) throw new Error("toggleDiscard: length changed");
}

export function reset(): void {
  setItems = null;
  items = () => [];
}
