import { scanProvenance } from "../provenance"
import type { Signal } from "../types"

export function detectImage(bytes: Uint8Array): Signal[] {
  return scanProvenance("image", bytes)
}
