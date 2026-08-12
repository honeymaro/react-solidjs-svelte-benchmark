import type { MetricEntry, RowShape } from "./metrics.js";

export declare const REGISTRY: Record<string, MetricEntry>;
export declare const EXEMPT_ANNOTATIONS: readonly string[];
export declare function requiredKeys(row: RowShape): string[];
export declare const WINDOW_MS: number;
