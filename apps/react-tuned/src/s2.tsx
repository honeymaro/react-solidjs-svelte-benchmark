import { useEffect, useRef, useState } from "react";
import * as core from "@bench/core";

// react-tuned, S2: the documented React escape hatch. The payload is held in a module-scope ref object, which
// React never touches, and only a version counter goes through state, so the buffer never
// participates in a state update at all. Same scenario as react-naive; the only difference is
// the container.

let bumpVersion: ((updater: (v: number) => number) => void) | null = null;
const payloadRef: { current: unknown } = { current: null };
let stored: unknown = null;
let mode: core.S2PutMode = "bare";
let drawCount = 0;

function S2Root(): React.ReactElement {
  const [version, setVersion] = useState(0);
  const hostRef = useRef<HTMLDivElement | null>(null);
  bumpVersion = setVersion;
  stored = payloadRef.current;

  useEffect(() => {
    if (hostRef.current === null || payloadRef.current === null) return;
    const canvas = core.s2MakeCanvas(hostRef.current);
    const target = core.s2Unwrap(payloadRef.current, mode);
    if (typeof target === "number") return; // sentinel put: nothing to draw
    core.s2Draw(canvas, target, core.S2_TRAVERSE_N);
    drawCount++;
  }, [version]);

  return <div id="s2-root" ref={hostRef} />;
}

export const s2 = {
  Root: S2Root,
  reset(): void {
    bumpVersion = null;
    payloadRef.current = null;
    stored = null;
    drawCount = 0;
    core.s2Release();
  },
  allocate(kind: core.S2Kind): void {
    core.s2Allocate(kind);
  },
  put(putMode: core.S2PutMode): void {
    if (bumpVersion === null) throw new Error("s2 not mounted");
    mode = putMode;
    payloadRef.current = core.s2Value(putMode);
    stored = payloadRef.current;
    bumpVersion((v) => v + 1);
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
