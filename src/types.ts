export type Kind = "text" | "image" | "audio" | "video"

export interface Signal {
  detector: string
  kind: Kind
  score: number
  weight: number
  evidence: string
}

export interface Result {
  kind: Kind | "unknown"
  verdict: "ai" | "human" | "unknown"
  confidence: number
  signals: Signal[]
}

export type Input = string | Uint8Array | URL
