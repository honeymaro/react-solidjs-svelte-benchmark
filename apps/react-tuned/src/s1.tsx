import { memo, useSyncExternalStore } from "react";
import * as core from "@bench/core";
import type { S1Config } from "@bench/core";
import { store } from "./store.js";

// react-tuned, S1: the shared-derivation variant. One derivation per invalidation, consumed
// by 30 components through useSyncExternalStore.
//
// Consumer re-execution unit: React re-runs each consumer's component body on every update,
// producing elements and reconciling. Solid and Svelte update a text node from a memo or
// derived with no component function re-executing. So React's tuned FLOOR includes 30
// component renders and theirs does not. The report prints a "consumer re-execution unit"
// column and always shows tuned absolute cost next to the tuned/naive ratio, because the
// ratio alone would hide that difference.

const Consumer = memo(function Consumer({ index }: { index: number }) {
  const value = useSyncExternalStore(store.subscribe, store.getSnapshot);
  core.count("componentRenders");
  core.count("consumerUpdates");
  return index === 0 ? (
    <span className="c" id="bench-sentinel">
      {value}
    </span>
  ) : (
    <span className="c">{value}</span>
  );
});

export function S1Root({ cfg }: { cfg: S1Config }): React.ReactElement {
  const consumers: React.ReactElement[] = [];
  for (let i = 0; i < cfg.consumers; i++) {
    consumers.push(<Consumer key={i} index={i} />);
  }
  return <div id="s1-root">{consumers}</div>;
}
