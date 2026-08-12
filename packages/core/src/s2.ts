import { makeFloat32, makePlainArray, sumRangeA, sumRangeB } from "./buffer.js";
import { drawWaveform } from "./canvas.js";
import { S2_F32_LEN, S2_PLAIN_LEN } from "./constants.js";

/**
 * S2 shared plumbing. The allocation, the traversal and the drawing all live here so the only
 * difference between apps is the container the buffer is put into.
 */
export type S2Kind = "f32" | "plain";
export type S2PutMode = "bare" | "nested" | "plain" | "sentinel";

export interface S2Payload {
  readonly kind: S2Kind;
  readonly data: Float32Array | number[];
}

/** Retained only here, so the harness can compare the state-read reference against it. */
let rawPayload: S2Payload | null = null;

export function s2Allocate(kind: S2Kind): S2Payload {
  const data = kind === "f32" ? makeFloat32(S2_F32_LEN) : makePlainArray(S2_PLAIN_LEN);
  rawPayload = { kind, data };
  return rawPayload;
}

export function s2Raw(): S2Payload | null {
  return rawPayload;
}

export function s2Release(): void {
  rawPayload = null;
}

/** What goes into the framework's container, per placement mode. */
export function s2Value(mode: S2PutMode): unknown {
  if (mode === "sentinel") return 1;
  const payload = rawPayload;
  if (payload === null) throw new Error("s2: allocate() first");
  if (mode === "nested") return { label: "nested", data: payload.data };
  return payload.data;
}

/** Unwraps whatever `s2Value` produced, so the probes compare like with like. */
export function s2Unwrap(stored: unknown, mode: S2PutMode): unknown {
  if (mode === "nested" && stored !== null && typeof stored === "object") {
    return (stored as { data: unknown }).data;
  }
  return stored;
}

export function s2Traverse(target: unknown, fn: "A" | "B", n: number): number {
  const arr = target as ArrayLike<number>;
  return fn === "A" ? sumRangeA(arr, n) : sumRangeB(arr, n);
}

export function s2Draw(canvas: HTMLCanvasElement, target: unknown, samples: number): void {
  const ctx = canvas.getContext("2d");
  if (ctx === null) throw new Error("s2: no 2d context");
  drawWaveform(ctx, target as ArrayLike<number>, samples);
}

export function s2MakeCanvas(host: Element): HTMLCanvasElement {
  const existing = host.querySelector("canvas");
  if (existing !== null) return existing as HTMLCanvasElement;
  const canvas = document.createElement("canvas");
  canvas.id = "s2-canvas";
  canvas.width = 300;
  canvas.height = 100;
  host.appendChild(canvas);
  return canvas;
}
