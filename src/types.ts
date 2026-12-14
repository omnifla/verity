export type Kind = "text" | "image" | "audio" | "video"

export interface Signal {
  detector: string
  kind: Kind
  score: number
  weight: number
  evidence: string
  /** Set only when this detector's scores were measured to mean what the verdict says, in both directions. */
  validated?: boolean
}

export interface Result {
  kind: Kind | "unknown"
  verdict: "ai" | "human" | "unknown"
  confidence: number
  signals: Signal[]
}

export type Input = string | Uint8Array | URL
