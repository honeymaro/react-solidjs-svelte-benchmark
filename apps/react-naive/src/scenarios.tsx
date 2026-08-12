import { memo, useEffect, useRef, useState } from "react";
import * as core from "@bench/core";
import type { S4Mode, S5Kind } from "@bench/core";

// S3-S7 for React. The variant differences the requirements specify are read from VARIANT:
// S5 naive keeps all 1,000 values in one object so subscribers invalidate coarsely, tuned gives
// each value its own cell; S6 naive puts the changing value in the create effect's dependency
// list, tuned splits create and update. S3, S4 and S7 have no variant distinction.
export const VARIANT: "naive" | "tuned" = "naive";

// ---------------------------------------------------------------- S3: virtual list
let setQuery: ((q: string) => void) | null = null;
let s3Rows: readonly core.Item[] = [];
let subscribed = true;
let unsubscribedSink = "";

function S3Root({ rows }: { rows: number }): React.ReactElement {
  const [query, setQ] = useState("");
  setQuery = setQ;
  if (s3Rows.length !== rows) s3Rows = core.makeItems(rows, 1, "counted");

  const filtered = core.filterByQuery(s3Rows, query);
  const win = core.computeWindow(
    0,
    core.S3_ROW_HEIGHT,
    core.S3_VISIBLE * core.S3_ROW_HEIGHT,
    filtered.length,
    core.S3_OVERSCAN,
  );
  const visible: React.ReactElement[] = [];
  for (let i = win.startIndex; i < win.endIndex; i++) {
    const item = filtered[i];
    if (item === undefined) continue;
    visible.push(
      <div className="row" key={item.id}>
        {item.name}
      </div>,
    );
  }
  return (
    <div id="s3-root">
      <input
        id="s3-input"
        onInput={(e) => {
          const value = (e.target as HTMLInputElement).value;
          // The control writes to a non-reactive variable: same keystrokes, no state update.
          if (subscribed) setQ(value);
          else unsubscribedSink = value;
        }}
      />
      <div id="s3-list" style={{ height: win.totalHeight }}>
        {visible}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------- S4: subtree
function S4Node({ i, mode }: { i: number; mode: S4Mode }): React.ReactElement {
  if (mode === "spread") {
    const bag = core.spreadBag(i);
    return <div className="n" {...bag} />;
  }
  if (mode === "dynamic") {
    const bag = core.spreadBag(i);
    return (
      <div
        className="n"
        data-a={bag["data-a"]}
        data-b={bag["data-b"]}
        data-c={bag["data-c"]}
        data-d={bag["data-d"]}
      />
    );
  }
  return <div className="n" data-a="a" data-b="b" data-c="c" data-d="d" />;
}

function S4Root({ mode, shown }: { mode: S4Mode; shown: boolean }): React.ReactElement {
  const nodes: React.ReactElement[] = [];
  if (shown) {
    for (let i = 0; i < core.S4_NODES; i++) nodes.push(<S4Node key={i} i={i} mode={mode} />);
  }
  return <div id="s4-root">{nodes}</div>;
}

let setShown: ((v: boolean) => void) | null = null;
function S4Host({ mode }: { mode: S4Mode }): React.ReactElement {
  const [shown, setS] = useState(true);
  setShown = setS;
  return <S4Root mode={mode} shown={shown} />;
}

// ---------------------------------------------------------------- S5: fine-grained updates
let s5Apply: ((frame: number, kind: S5Kind) => void) | null = null;
const plainVars: number[] = [];

const S5Cell = memo(function S5Cell({ value }: { value: number }): React.ReactElement {
  core.count("consumerUpdates");
  return <span className="v">{value}</span>;
});

function S5Naive({ count }: { count: number }): React.ReactElement {
  // One object: every update replaces it, so all subscribers invalidate.
  const [values, setValues] = useState<number[]>(() => core.initialValues().slice(0, count));
  s5Apply = (frame, kind) => {
    if (kind === "empty") return;
    const batch = core.nextBatch(frame);
    if (kind === "plainVars") {
      for (const i of batch) plainVars[i] = core.nextValue(plainVars[i] ?? 0);
      return;
    }
    setValues((prev) => {
      const next = prev.slice();
      for (const i of batch) next[i] = core.nextValue(next[i] ?? 0);
      return next;
    });
  };
  const cells: React.ReactElement[] = [];
  for (let i = 0; i < count; i++) cells.push(<S5Cell key={i} value={values[i] ?? 0} />);
  return <div id="s5-root">{cells}</div>;
}

/** tuned: one independent store slot per value, so only the 10 that changed re-render. */
class SlotStore {
  private values: number[] = [];
  private readonly listeners = new Map<number, Set<() => void>>();
  init(count: number): void {
    this.values = core.initialValues().slice(0, count);
  }
  get(i: number): number {
    return this.values[i] ?? 0;
  }
  subscribe(i: number, fn: () => void): () => void {
    let set = this.listeners.get(i);
    if (set === undefined) {
      set = new Set();
      this.listeners.set(i, set);
    }
    set.add(fn);
    return () => set!.delete(fn);
  }
  update(indices: readonly number[]): void {
    for (const i of indices) {
      this.values[i] = core.nextValue(this.values[i] ?? 0);
      const set = this.listeners.get(i);
      if (set !== undefined) for (const fn of set) fn();
    }
  }
}
const slots = new SlotStore();

function S5TunedCell({ index }: { index: number }): React.ReactElement {
  const [value, setValue] = useState(() => slots.get(index));
  useEffect(() => slots.subscribe(index, () => setValue(slots.get(index))), [index]);
  core.count("consumerUpdates");
  return <span className="v">{value}</span>;
}

function S5Tuned({ count }: { count: number }): React.ReactElement {
  const [ready] = useState(() => {
    slots.init(count);
    return true;
  });
  s5Apply = (frame, kind) => {
    if (kind === "empty") return;
    const batch = core.nextBatch(frame);
    if (kind === "plainVars") {
      for (const i of batch) plainVars[i] = core.nextValue(plainVars[i] ?? 0);
      return;
    }
    slots.update(batch);
  };
  const cells: React.ReactElement[] = [];
  if (ready) for (let i = 0; i < count; i++) cells.push(<S5TunedCell key={i} index={i} />);
  return <div id="s5-root">{cells}</div>;
}

// ---------------------------------------------------------------- S6: widget lifecycle
let s6Bump: ((v: number) => void) | null = null;

function S6Root(): React.ReactElement {
  const [value, setValue] = useState(0);
  const hostRef = useRef<HTMLDivElement | null>(null);
  const widgetRef = useRef<core.StubWidget | null>(null);
  s6Bump = setValue;

  if (VARIANT === "naive") {
    // The changing value is in the create effect's dependency list, so the effect tears the
    // widget down and creates a new one on every change. In a real product this is the bug where
    // the widget's scroll position, sort order or zoom level resets.
    useEffect(() => {
      if (hostRef.current === null) return undefined;
      const widget = core.createStubWidget(hostRef.current);
      core.setWidgetMounted(true);
      widget.update(value);
      // The flag tracks whether the COMPONENT is mounted, not whether the effect is re-running,
      // so a re-creation destroy is counted as destroyWhileMounted and only the final teardown
      // counts as destroyAfterUnmount. Lowering it here would make every destroy look like a
      // teardown and collapse the distinction the 4-tuple exists to draw.
      return () => {
        widget.destroy();
      };
    }, [value]);
  } else {
    // Split effects: create once, update on change.
    useEffect(() => {
      if (hostRef.current === null) return undefined;
      widgetRef.current = core.createStubWidget(hostRef.current);
      core.setWidgetMounted(true);
      return () => {
        widgetRef.current?.destroy();
        widgetRef.current = null;
      };
    }, []);
    useEffect(() => {
      widgetRef.current?.update(value);
    }, [value]);
  }

  return <div id="s6-root" ref={hostRef} />;
}

// ---------------------------------------------------------------- exports
export const scenarios = {
  S3Root,
  S4Host,
  S5Naive,
  S5Tuned,
  S6Root,
  s3: {
    setQuery(q: string): void {
      setQuery?.(q);
    },
    setSubscribed(on: boolean): void {
      subscribed = on;
      if (!on) unsubscribedSink = "";
    },
    rowCount(): number {
      return document.querySelectorAll("#s3-list .row").length;
    },
    reset(): void {
      setQuery = null;
      s3Rows = [];
      subscribed = true;
    },
  },
  s4: {
    toggle(shown: boolean): void {
      setShown?.(shown);
    },
    nodeCount(): number {
      return document.querySelectorAll("#s4-root .n").length;
    },
    reset(): void {
      setShown = null;
    },
  },
  s5: {
    tick(frame: number, kind: S5Kind): void {
      s5Apply?.(frame, kind);
    },
    reset(): void {
      s5Apply = null;
      plainVars.length = 0;
    },
  },
  s6: {
    bump(v: number): void {
      s6Bump?.(v);
    },
    reset(): void {
      s6Bump = null;
      core.resetWidgetState();
    },
  },
};
