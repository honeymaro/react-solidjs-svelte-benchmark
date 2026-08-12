import { bump } from "./counters.js";

/** Shared canvas drawing: the component reads the state value and draws it here. */
export function drawWaveform(
  ctx: CanvasRenderingContext2D,
  data: ArrayLike<number>,
  samples: number,
): void {
  if (__BENCH_LEVEL__ >= 1) bump("drawCalls");
  const { width, height } = ctx.canvas;
  ctx.clearRect(0, 0, width, height);
  ctx.beginPath();
  const step = Math.max(1, Math.floor(samples / width));
  const mid = height / 2;
  for (let x = 0, i = 0; x < width; x++, i += step) {
    const v = (data[i] as number) ?? 0;
    const y = mid + v * mid;
    if (x === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  }
  ctx.stroke();
}
