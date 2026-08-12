/**
 * S2 support. `sumRangeA` and `sumRangeB` are byte-identical so each reference under
 * test gets its own inline cache: a single call with a proxied array would otherwise
 * permanently polymorphise the shared `arr[i]` site and make the published penalty a
 * function of call order.
 */
export function sumRangeA(arr: ArrayLike<number>, n: number): number {
  let sum = 0;
  for (let i = 0; i < n; i++) sum += arr[i] as number;
  return sum;
}

export function sumRangeB(arr: ArrayLike<number>, n: number): number {
  let sum = 0;
  for (let i = 0; i < n; i++) sum += arr[i] as number;
  return sum;
}

export function makeFloat32(len: number): Float32Array {
  const buf = new Float32Array(len);
  for (let i = 0; i < len; i++) buf[i] = Math.sin(i * 0.001);
  return buf;
}

export function makePlainArray(len: number): number[] {
  const arr = new Array<number>(len);
  for (let i = 0; i < len; i++) arr[i] = Math.sin(i * 0.001);
  return arr;
}

/**
 * The wrapping verdict is a table of independent probes, not one identity check.
 * `readBack.buffer === raw.buffer` is the probe that detects a copy, since a copy has a
 * different ArrayBuffer; identity alone cannot see one.
 */
export interface WrapProbes {
  identical: boolean;
  sameBuffer: boolean | "n/a";
  prototypeIntact: boolean;
  isView: boolean;
  ctorName: string;
  byteOffset: number | "n/a";
  byteLength: number | "n/a";
  writeThrough: boolean;
}

export function probeWrapping(raw: unknown, readBack: unknown): WrapProbes {
  const rawIsView = ArrayBuffer.isView(raw as ArrayBufferView);
  const backIsView = ArrayBuffer.isView(readBack as ArrayBufferView);
  let writeThrough = false;
  try {
    const target = readBack as Record<number, number>;
    const source = raw as Record<number, number>;
    const before = source[0]!;
    target[0] = before + 1;
    writeThrough = source[0] === before + 1;
    target[0] = before;
    source[0] = before;
  } catch {
    writeThrough = false;
  }
  return {
    identical: raw === readBack,
    sameBuffer:
      rawIsView && backIsView
        ? (raw as ArrayBufferView).buffer === (readBack as ArrayBufferView).buffer
        : "n/a",
    prototypeIntact: Object.getPrototypeOf(readBack) === Object.getPrototypeOf(raw),
    isView: backIsView,
    ctorName: (readBack as object)?.constructor?.name ?? "unknown",
    byteOffset: backIsView ? (readBack as ArrayBufferView).byteOffset : "n/a",
    byteLength: backIsView ? (readBack as ArrayBufferView).byteLength : "n/a",
    writeThrough,
  };
}
