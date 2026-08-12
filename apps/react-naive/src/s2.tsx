import { useEffect, useRef, useState } from "react";
import * as core from "@bench/core";

// react-naive, S2: the buffer goes into React's DEFAULT container - a state object recreated on
// every update. React never proxies state, so this is the closest thing React has to a
// deep-reactive container, and that asymmetry is reported rather than hidden: the wrapping
// question does not apply to React the way it does to Solid and Svelte.
//
// A component reads the value out of state and draws it to canvas, which is what makes the read
// a reactive read rather than a bare property access.

let setStored: ((value: { v: unknown }) => void) | null = null;
let stored: unknown = null;
let mode: core.S2PutMode = "bare";
let drawCount = 0;

function S2Root(): React.ReactElement {
  const [state, setState] = useState<{ v: unknown }>({ v: null });
  const hostRef = useRef<HTMLDivElement | null>(null);
  setStored = setState;
  stored = state.v;

  useEffect(() => {
    if (hostRef.current === null || state.v === null) return;
    const canvas = core.s2MakeCanvas(hostRef.current);
    const target = core.s2Unwrap(state.v, mode);
    if (typeof target === "number") return; // sentinel put: nothing to draw
    core.s2Draw(canvas, target, core.S2_TRAVERSE_N);
    drawCount++;
  }, [state]);

  return <div id="s2-root" ref={hostRef} />;
}

export const s2 = {
  Root: S2Root,
  reset(): void {
    setStored = null;
    stored = null;
    drawCount = 0;
    core.s2Release();
  },
  allocate(kind: core.S2Kind): void {
    core.s2Allocate(kind);
  },
  put(putMode: core.S2PutMode): void {
    if (setStored === null) throw new Error("s2 not mounted");
    mode = putMode;
    setStored({ v: core.s2Value(putMode) });
  },
  readBack(): unknown {
    return core.s2Unwrap(stored, mode);
  },
  traverse(fn: "A" | "B", n: number): number {
    return core.s2Traverse(core.s2Unwrap(stored, mode), fn, n);
  },
  draw(): void {
    const host = document.getElementById("s2-root");
    if (host === null) throw new Error("s2 not mounted");
    core.s2Draw(core.s2MakeCanvas(host), core.s2Unwrap(stored, mode), core.S2_TRAVERSE_N);
    drawCount++;
  },
  drawCount(): number {
    return drawCount;
  },
};
