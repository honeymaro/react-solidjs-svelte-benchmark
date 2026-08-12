// Every design constant lives in constants.json so the page and the Node-side harness read
// the same single source. Every reported ratio is a function of these numbers, and they are
// reprinted in README.md.
import raw from "./constants.json";

export const ALL_CONSTANTS = raw;

export const SEED = raw.SEED;

/** Fixed for all scenarios. Rule 5-9 prohibits varying the window length per scenario. */
export const WINDOW_MS = raw.WINDOW_MS;

export const S1_ITEMS = raw.S1_ITEMS;
export const S1_CONSUMERS = raw.S1_CONSUMERS;
export const S1_READY_FRACTION = raw.S1_READY_FRACTION;
export const S1_ACTIONS = raw.S1_ACTIONS;
export const S1_ACTION_INTERVAL_MS = raw.S1_ACTION_INTERVAL_MS;
export const S1_WARMUP_ACTIONS = raw.S1_WARMUP_ACTIONS;

export const QUIESCENCE_MS = raw.QUIESCENCE_MS;
export const S3_QUIESCENCE_MS = raw.S3_QUIESCENCE_MS;
export const POLL_TIMEOUT_MS = raw.POLL_TIMEOUT_MS;
export const WASHOUT_IDLE_MS = raw.WASHOUT_IDLE_MS;

export const S2_F32_LEN = raw.S2_F32_LEN;
export const S2_PLAIN_LEN = raw.S2_PLAIN_LEN;
export const S2_TRAVERSE_N = raw.S2_TRAVERSE_N;
export const S2_TRAVERSE_REPS = raw.S2_TRAVERSE_REPS;
export const S2_TRAVERSE_DISCARD = raw.S2_TRAVERSE_DISCARD;

export const S3_ROWS = raw.S3_ROWS;
export const S3_VISIBLE = raw.S3_VISIBLE;
export const S3_ROW_HEIGHT = raw.S3_ROW_HEIGHT;
export const S3_OVERSCAN = raw.S3_OVERSCAN;
export const S3_KEYSTROKES = raw.S3_KEYSTROKES;
export const S3_KEYSTROKE_INTERVAL_MS = raw.S3_KEYSTROKE_INTERVAL_MS;

export const S4_NODES = raw.S4_NODES;
export const S4_ATTRS = raw.S4_ATTRS;

export const S5_VALUES = raw.S5_VALUES;
export const S5_PER_FRAME = raw.S5_PER_FRAME;
export const S5_DURATION_MS = raw.S5_DURATION_MS;

export const S6_CHANGES = raw.S6_CHANGES;
export const S7_CYCLES = raw.S7_CYCLES;
