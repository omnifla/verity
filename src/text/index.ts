import type { Signal } from "../types";

export * from "./synthid";

const clamp = (n: number, lo: number, hi: number) =>
  Math.min(hi, Math.max(lo, n));

export function detectText(text: string): Signal[] {
  if (text.length < 300) return [];
  const sentences = text
    .split(/(?<=[.!?])\s+/)
    .map((s) => s.trim())
    .filter(Boolean);
  if (sentences.length < 5) return [];

  const lengths = sentences.map((s) => s.split(/\s+/).length);
  const mean = lengths.reduce((a, b) => a + b, 0) / lengths.length;
  const variance =
    lengths.reduce((a, b) => a + (b - mean) ** 2, 0) / lengths.length;
  const cv = Math.sqrt(variance) / mean;

  return [
    {
      detector: "text-burstiness",
      kind: "text",
      score: clamp(1 - cv / 0.8, 0.2, 0.8),
      weight: 0.3,
      evidence: `sentence length variation ${cv.toFixed(2)} (weak heuristic)`,
    },
  ];
}
