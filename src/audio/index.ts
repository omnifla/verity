import { scanProvenance } from "../provenance";
import type { Signal } from "../types";

export function detectAudio(bytes: Uint8Array): Signal[] {
  return scanProvenance("audio", bytes);
}
