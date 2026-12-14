import { scanProvenance } from "../provenance";
import type { Signal } from "../types";

export function detectImage(bytes: Uint8Array): Signal[] {
  return scanProvenance("image", bytes);
}

export {
  defaultImageModel,
  detectImageModel,
  fetchModel,
  resolveModel,
} from "./model";
export type { ImageModel, ImageModelOptions } from "./model";
