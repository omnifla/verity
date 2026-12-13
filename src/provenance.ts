import type { Kind, Signal } from "./types"

const WINDOW = 8 * 1024 * 1024

const MARKERS: [string, number][] = [
  ["trainedAlgorithmicMedia", 0.98],
  ["compositeWithTrainedAlgorithmicMedia", 0.9],
  ["algorithmicMedia", 0.9]
]

const decoder = new TextDecoder("latin1")

function scannable(bytes: Uint8Array): string {
  if (bytes.length <= WINDOW * 2) return decoder.decode(bytes)
  return decoder.decode(bytes.subarray(0, WINDOW)) + decoder.decode(bytes.subarray(bytes.length - WINDOW))
}

export function scanProvenance(kind: Exclude<Kind, "text">, bytes: Uint8Array): Signal[] {
  const text = scannable(bytes)
  const hasManifest = text.includes("c2pa") && text.includes("jumb")

  for (const [marker, score] of MARKERS) {
    if (text.includes(marker)) {
      return [
        {
          detector: "provenance",
          kind,
          score,
          weight: 10,
          evidence: `digital source type "${marker}"${hasManifest ? " in C2PA manifest" : " in embedded metadata"}`
        }
      ]
    }
  }

  if (hasManifest) {
    return [
      {
        detector: "provenance",
        kind,
        score: 0.5,
        weight: 0,
        evidence: "C2PA manifest present, no AI source type assertion found"
      }
    ]
  }

  return []
}
