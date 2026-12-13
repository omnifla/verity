import { scanProvenance } from "../provenance"
import type { Signal } from "../types"

export function detectVideo(bytes: Uint8Array): Signal[] {
  return scanProvenance("video", bytes)
}
