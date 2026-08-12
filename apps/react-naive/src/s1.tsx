import { createContext, memo, useContext, useEffect, useState } from "react";
import * as core from "@bench/core";
import type { Item, ItemState, S1Config } from "@bench/core";

// react-naive, S1: the duplicated-derivation variant. Items live in a shallow container
// (useState), one context carries them, and each of the 30 consumers calls the shared
// derivation in its own render body. React.memo does not stop a context update, so all
// consumers re-run - that is the shape being measured.

const ItemsContext = createContext<readonly Item[]>([]);

interface ConsumerProps {
  readonly index: number;
  readonly read: core.ReadMode;
}

const Consumer = memo(function Consumer({ index, read }: ConsumerProps) {
  const items = useContext(ItemsContext);
  core.count("componentRenders");
  core.count(`consumerUpdates`);
  const ready = core.filterReady(items);
  const value = core.project(ready, read);
  // Consumer 0 owns the sentinel text node that both latency co-primaries observe, so
  // the harness needs no extra derivation and filterCalls stays consumers x actions.
  return index === 0 ? (
    <span className="c" id="bench-sentinel">
      {value}
    </span>
  ) : (
    <span className="c">{value}</span>
  );
});

let applyToggle: ((index: number, to: ItemState) => void) | null = null;
let currentItems: readonly Item[] = [];
let currentShape: core.ItemShape = "counted";

export function S1Root({ cfg }: { cfg: S1Config }): React.ReactElement {
  const [items, setItems] = useState<readonly Item[]>(() =>
    core.makeItems(cfg.items, cfg.readyFraction, cfg.shape),
  );

  currentItems = items;
  currentShape = cfg.shape;

  useEffect(() => {
    core.count("effectRuns");
    applyToggle = (index, to) => {
      setItems((current) => core.toggleShallow(current, index, to, cfg.shape));
    };
    return () => {
      applyToggle = null;
    };
  }, [cfg.shape]);

  const consumers: React.ReactElement[] = [];
  for (let i = 0; i < cfg.consumers; i++) {
    consumers.push(<Consumer key={i} index={i} read={cfg.read} />);
  }
  return (
    <ItemsContext.Provider value={items}>
      <div id="s1-root">{consumers}</div>
    </ItemsContext.Provider>
  );
}

export function toggle(index: number, to: ItemState): void {
  if (applyToggle === null) throw new Error("s1 not mounted");
  applyToggle(index, to);
}

/** The `toggle-only` control: the mandated core toggle, result discarded. */
export function toggleDiscard(index: number, to: ItemState): void {
  const next = core.toggleShallow(currentItems, index, to, currentShape);
  if (next.length !== currentItems.length) throw new Error("toggleDiscard: length changed");
}
