import * as core from "@bench/core";
import type { S4Mode, S5Kind } from "@bench/core";

// S3-S7 state for Svelte. Same variant rules as the other apps: S5 naive keeps one array so the
// whole list invalidates, tuned gives each value its own state cell; S6 naive re-creates the
// widget whenever the tracked value changes, tuned splits create from update. S3, S4 and S7 have
// no variant distinction.
export const VARIANT: "naive" | "tuned" = "tuned";

class S3Store {
  query = $state("");
  rows: readonly core.Item[] = [];
  subscribed = true;
  private sink = "";

  init(rows: number): void {
    if (this.rows.length !== rows) this.rows = core.makeItems(rows, 1, "counted");
  }

  input(value: string): void {
    // The control writes to a non-reactive field: same keystrokes, no state update.
    if (this.subscribed) this.query = value;
    else this.sink = value;
  }

  get view(): { rows: readonly core.Item[]; height: number } {
    const filtered = core.filterByQuery(this.rows, this.query);
    const win = core.computeWindow(
      0,
      core.S3_ROW_HEIGHT,
      core.S3_VISIBLE * core.S3_ROW_HEIGHT,
      filtered.length,
      core.S3_OVERSCAN,
    );
    return { rows: filtered.slice(win.startIndex, win.endIndex), height: win.totalHeight };
  }

  reset(): void {
    this.query = "";
    this.rows = [];
    this.subscribed = true;
  }
}

class S4Store {
  shown = $state(true);
  mode: S4Mode = "spread";
  indices: number[] = Array.from({ length: core.S4_NODES }, (_u, i) => i);
  bag(i: number): core.SpreadBag {
    return core.spreadBag(i);
  }
  reset(): void {
    this.shown = true;
  }
}

class S5Store {
  /** naive: one array, so replacing it invalidates every consumer. */
  values = $state<number[]>([]);
  /** tuned: one independent cell per value. */
  cells = $state<number[]>([]);
  count = 0;
  private plain: number[] = [];

  init(count: number): void {
    this.count = count;
    const initial = core.initialValues().slice(0, count);
    if (VARIANT === "naive") this.values = initial;
    else this.cells = initial;
  }

  tick(frame: number, kind: S5Kind): void {
    if (kind === "empty") return;
    const batch = core.nextBatch(frame);
    if (kind === "plainVars") {
      for (const i of batch) this.plain[i] = core.nextValue(this.plain[i] ?? 0);
      return;
    }
    if (VARIANT === "naive") {
      const next = this.values.slice();
      for (const i of batch) next[i] = core.nextValue(next[i] ?? 0);
      this.values = next;
    } else {
      // A $state array proxies per index, so writing one index notifies only that index.
      for (const i of batch) this.cells[i] = core.nextValue(this.cells[i] ?? 0);
    }
  }

  get list(): number[] {
    return VARIANT === "naive" ? this.values : this.cells;
  }

  reset(): void {
    this.values = [];
    this.cells = [];
    this.plain = [];
  }
}

class S6Store {
  value = $state(0);
  bump(v: number): void {
    this.value = v;
  }
  reset(): void {
    this.value = 0;
    core.resetWidgetState();
  }
}

export const s3 = new S3Store();
export const s4 = new S4Store();
export const s5 = new S5Store();
export const s6 = new S6Store();
