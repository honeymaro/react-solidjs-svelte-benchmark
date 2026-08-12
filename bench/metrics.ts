/**
 * Typed view over the metric registry. The runtime source is metrics-registry.mjs, imported
 * by both this module (for the specs) and the Node analyzer, so the two cannot drift.
 */
export type Level = "L0" | "L1" | "L0M";
export type Pacing = "fixed" | "selfPaced";
export type Kind =
  | "ratioScale"
  | "integerCount"
  | "signedScalar"
  | "derivedRatio"
  | "booleanProbe"
  | "gateOnly"
  | "intermediate"
  | "diagnostic";

export interface RowShape {
  scenario: string;
  level: Level;
  pacing: Pacing;
  controlKind: string;
  subMode: string;
}

export interface MetricEntry {
  kind: Kind;
  producedOn: (row: RowShape) => boolean;
  note?: string;
}

export {
  REGISTRY,
  EXEMPT_ANNOTATIONS,
  requiredKeys,
  WINDOW_MS,
} from "./metrics-registry.mjs";
