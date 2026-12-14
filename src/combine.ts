import type { Kind, Result, Signal } from "./types"

export function combine(kind: Kind | "unknown", signals: Signal[]): Result {
  const weighted = signals.filter((s) => s.weight > 0)
  if (weighted.length === 0) {
    return { kind, verdict: "unknown", confidence: 0, signals }
  }
  const total = weighted.reduce((sum, s) => sum + s.weight, 0)
  const raw = weighted.reduce((sum, s) => sum + s.score * s.weight, 0) / total
  const confidence = Math.round(raw * 1000) / 1000
  // an unvalidated heuristic alone can move the score, but never decides the verdict
  if (!weighted.some((s) => s.validated)) return { kind, verdict: "unknown", confidence, signals }
  return { kind, verdict: confidence >= 0.5 ? "ai" : "human", confidence, signals }
}
