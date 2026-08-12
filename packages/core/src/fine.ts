import { S5_PER_FRAME, S5_VALUES, SEED } from "./constants.js";
import { mulberry32 } from "./rng.js";

/**
 * S5: which 10 of 1,000 values change on frame `n`. Deterministic, so the update pattern
 * is identical in every app and only the reactivity layer differs.
 */
const schedule: number[][] = [];

function ensure(frames: number): void {
  const rand = mulberry32(SEED ^ 0x5f356495);
  while (schedule.length < frames) {
    const batch: number[] = [];
    for (let i = 0; i < S5_PER_FRAME; i++) {
      batch.push(Math.floor(rand() * S5_VALUES));
    }
    schedule.push(batch);
  }
}

export function nextBatch(frame: number): readonly number[] {
  ensure(frame + 1);
  return schedule[frame]!;
}

export function initialValues(): number[] {
  const rand = mulberry32(SEED ^ 0x1b873593);
  const out = new Array<number>(S5_VALUES);
  for (let i = 0; i < S5_VALUES; i++) out[i] = Math.floor(rand() * 1000);
  return out;
}

export function nextValue(prev: number): number {
  return (prev * 31 + 17) % 100000;
}
