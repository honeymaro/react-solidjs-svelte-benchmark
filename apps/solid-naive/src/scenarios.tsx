import { For, createEffect, createMemo, createSignal, onCleanup, type Accessor, type Setter } from "solid-js";
import * as core from "@bench/core";
import type { S4Mode, S5Kind } from "@bench/core";

// S3-S7 for Solid. Same variant rules as every other app: S5 naive keeps one array so the whole
// list invalidates, tuned gives each value its own signal; S6 naive reads the changing signal
// inside the create effect so the effect re-runs and recreates the widget, tuned splits create
// from update. S3, S4 and S7 have no variant distinction.
export const VARIANT: "naive" | "tuned" = "naive";

// ---------------------------------------------------------------- S3
let s3Query: Accessor<string> = () => "";
let s3SetQuery: Setter<string> | null = null;
let s3Rows: readonly core.Item[] = [];
let subscribed = true;
let unsubscribedSink = "";

function S3Root(props: { rows: number }) {
  const [query, setQuery] = createSignal("");
  s3Query = query;
  s3SetQuery = setQuery;
  s3Rows = core.makeItems(props.rows, 1, "counted");

  // Memoized: the template reads this in two places (list height and rows), and without a
  // memo the filter would run twice per keystroke - measured as 8 searchCalls against the
  // other frameworks' 4.
  const view = createMemo(() => {
    const filtered = core.filterByQuery(s3Rows, query());
    const win = core.computeWindow(
      0,
      core.S3_ROW_HEIGHT,
      core.S3_VISIBLE * core.S3_ROW_HEIGHT,
      filtered.length,
      core.S3_OVERSCAN,
    );
    return { rows: filtered.slice(win.startIndex, win.endIndex), height: win.totalHeight };
  });

  return (
    <div id="s3-root">
      <input
        id="s3-input"
        onInput={(e) => {
          const value = (e.target as HTMLInputElement).value;
          if (subscribed) setQuery(value);
          else unsubscribedSink = value;
        }}
      />
      <div id="s3-list" style={{ height: `${view().height}px` }}>
        <For each={view().rows}>{(item) => <div class="row">{item.name}</div>}</For>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------- S4
let s4Shown: Setter<boolean> | null = null;

function S4Node(props: { i: number; mode: S4Mode }) {
  if (props.mode === "spread") {
    return <div class="n" {...core.spreadBag(props.i)} />;
  }
  if (props.mode === "dynamic") {
    const bag = core.spreadBag(props.i);
    return (
      <div
        class="n"
        data-a={bag["data-a"]}
        data-b={bag["data-b"]}
        data-c={bag["data-c"]}
        data-d={bag["data-d"]}
      />
    );
  }
  return <div class="n" data-a="a" data-b="b" data-c="c" data-d="d" />;
}

function S4Host(props: { mode: S4Mode }) {
  const [shown, setShown] = createSignal(true);
  s4Shown = setShown;
  const indices: number[] = [];
  for (let i = 0; i < core.S4_NODES; i++) indices.push(i);
  return (
    <div id="s4-root">
      {shown() ? <For each={indices}>{(i) => <S4Node i={i} mode={props.mode} />}</For> : null}
    </div>
  );
}

// ---------------------------------------------------------------- S5
let s5Apply: ((frame: number, kind: S5Kind) => void) | null = null;
const plainVars: number[] = [];

function S5Root(props: { count: number }) {
  const initial = core.initialValues().slice(0, props.count);
  const indices: number[] = [];
  for (let i = 0; i < props.count; i++) indices.push(i);

  if (VARIANT === "naive") {
    // One signal holding the whole array: every update replaces it and the list invalidates.
    const [values, setValues] = createSignal<number[]>(initial);
    s5Apply = (frame, kind) => {
      if (kind === "empty") return;
      const batch = core.nextBatch(frame);
      if (kind === "plainVars") {
        for (const i of batch) plainVars[i] = core.nextValue(plainVars[i] ?? 0);
        return;
      }
      const next = values().slice();
      for (const i of batch) next[i] = core.nextValue(next[i] ?? 0);
      setValues(next);
    };
    return (
      <div id="s5-root">
        <For each={indices}>
          {(i) => <span class="v">{(core.count("consumerUpdates"), values()[i] ?? 0)}</span>}
        </For>
      </div>
    );
  }

  // tuned: one independent signal per value, so only the 10 that changed recompute.
  const cells = indices.map((i) => createSignal(initial[i] ?? 0));
  s5Apply = (frame, kind) => {
    if (kind === "empty") return;
    const batch = core.nextBatch(frame);
    if (kind === "plainVars") {
      for (const i of batch) plainVars[i] = core.nextValue(plainVars[i] ?? 0);
      return;
    }
    for (const i of batch) {
      const cell = cells[i];
      if (cell !== undefined) cell[1](core.nextValue(cell[0]()));
    }
  };
  return (
    <div id="s5-root">
      <For each={indices}>
        {(i) => <span class="v">{(core.count("consumerUpdates"), cells[i]![0]())}</span>}
      </For>
    </div>
  );
}

// ---------------------------------------------------------------- S6
let s6Set: Setter<number> | null = null;

function S6Root() {
  const [value, setValue] = createSignal(0);
  s6Set = setValue;
  let host: HTMLDivElement | undefined;
  let widget: core.StubWidget | null = null;

  if (VARIANT === "naive") {
    // The create effect READS the changing signal, so it re-runs on every change and creates a
    // new widget each time. Solid has no implicit teardown, so whether the previous instance is
    // destroyed depends on onCleanup being registered - which is exactly the difference the
    // leakedInstances count exposes.
    createEffect(() => {
      const v = value();
      if (host === undefined) return;
      const w = core.createStubWidget(host);
      core.setWidgetMounted(true);
      w.update(v);
      onCleanup(() => {
        w.destroy();
      });
    });
  } else {
    createEffect(() => {
      if (host === undefined) return;
      widget = core.createStubWidget(host);
      core.setWidgetMounted(true);
      onCleanup(() => {
        widget?.destroy();
        widget = null;
      });
    });
    createEffect(() => {
      const v = value();
      widget?.update(v);
    });
  }

  return <div id="s6-root" ref={host} />;
}

// ---------------------------------------------------------------- exports
export const scenarios = {
  S3Root,
  S4Host,
  S5Root,
  S6Root,
  s3: {
    setQuery(q: string): void {
      s3SetQuery?.(q);
    },
    setSubscribed(on: boolean): void {
      subscribed = on;
      if (!on) unsubscribedSink = "";
    },
    rowCount(): number {
      return document.querySelectorAll("#s3-list .row").length;
    },
    reset(): void {
      s3SetQuery = null;
      s3Query = () => "";
      s3Rows = [];
      subscribed = true;
    },
  },
  s4: {
    toggle(shown: boolean): void {
      s4Shown?.(shown);
    },
    nodeCount(): number {
      return document.querySelectorAll("#s4-root .n").length;
    },
    reset(): void {
      s4Shown = null;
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
      s6Set?.(v);
    },
    reset(): void {
      s6Set = null;
      core.resetWidgetState();
    },
  },
};
