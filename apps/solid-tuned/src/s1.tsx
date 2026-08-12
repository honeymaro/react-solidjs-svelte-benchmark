import { createMemo, createSignal, type Accessor, type Setter } from "solid-js";
import * as core from "@bench/core";
import type { Item, ItemState, S1Config } from "@bench/core";

// solid-tuned, S1: the shared-derivation variant. One createMemo runs the filter once per
// invalidation and all 30 consumers read it. Solid component bodies still run exactly once,
// and no component function re-executes on an update: only the JSX expression that reads the
// memo recomputes and writes its text node. That is a different consumer re-execution unit
// from React's, and the report prints the unit next to the number.

let items: Accessor<readonly Item[]> = () => [];
let setItems: Setter<readonly Item[]> | null = null;
let shape: core.ItemShape = "counted";
let projected: Accessor<string> = () => "";

function Consumer(props: { index: number }) {
  return (
    <span class="c" id={props.index === 0 ? "bench-sentinel" : undefined}>
      {(core.count("consumerUpdates"), projected())}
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

  const ready = createMemo(() => core.filterReady(get()));
  projected = createMemo(() => core.project(ready(), props.cfg.read));

  const indices: number[] = [];
  for (let i = 0; i < props.cfg.consumers; i++) indices.push(i);

  return <div id="s1-root">{indices.map((i) => <Consumer index={i} />)}</div>;
}

export function toggle(index: number, to: ItemState): void {
  if (setItems === null) throw new Error("s1 not mounted");
  setItems(core.toggleShallow(items(), index, to, shape));
}

export function toggleDiscard(index: number, to: ItemState): void {
  const next = core.toggleShallow(items(), index, to, shape);
  if (next.length !== items().length) throw new Error("toggleDiscard: length changed");
}

export function reset(): void {
  setItems = null;
  items = () => [];
  projected = () => "";
}
