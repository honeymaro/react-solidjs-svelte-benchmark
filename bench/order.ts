import type { AppEntry } from "./apps.js";

/**
 * The mandated rotation. Every appended block (deep arms, sweep arms, the baseline
 * replicate) is rotated by the same formula within itself: leaving them at fixed
 * positions gives every pairwise comparison among them a CONSTANT slot offset, and a
 * constant offset satisfies every difference condition maximally, so a systematic order
 * effect would be certified as the most confident verdict the machinery can emit.
 */
export function rotate<T>(items: readonly T[], round: number): T[] {
  const out: T[] = [];
  for (let i = 0; i < items.length; i++) {
    out.push(items[(i + round) % items.length]!);
  }
  return out;
}

export interface Arm {
  readonly app: AppEntry;
  readonly container: "shallow" | "deep";
  readonly consumers: number;
  readonly items: number;
  readonly replicate: boolean;
  /** Rotation block: 0 = the six apps, 1 = deep arms, 2 = sweep arms, 3 = replicate. */
  readonly block: number;
}

export interface OrderedArm extends Arm {
  readonly slot: number;
  readonly blockSlot: number;
}

/** Rotates each block independently and concatenates, recording slot and blockSlot. */
export function orderArms(blocks: readonly Arm[][], round: number): OrderedArm[] {
  const out: OrderedArm[] = [];
  let slot = 0;
  for (const block of blocks) {
    const rotated = rotate(block, round);
    for (let i = 0; i < rotated.length; i++) {
      out.push({ ...rotated[i]!, slot: slot++, blockSlot: i });
    }
  }
  return out;
}
