import { detect, detectFile, type DetectOptions } from "./detect";
import type { ImageModel } from "./image";

export interface VerityOptions extends Omit<DetectOptions, "image"> {
  /** Image classifier to run: `true` for the default, an ImageModel, or an "owner/repo" / URL holding a verity.json. */
  model?: ImageModel | string | true;
  cacheDir?: string;
}

function create(defaults: VerityOptions = {}) {
  const options = (extra: DetectOptions): DetectOptions => {
    const { model, cacheDir, ...rest } = defaults;
    return {
      ...rest,
      ...(self.model ? { image: { model: self.model, cacheDir } } : {}),
      ...extra,
    };
  };
  const self = {
    /** Set to an ImageModel (or true) to classify images with ONNX. */
    model: defaults.model,
    detect: (input: Parameters<typeof detect>[0], extra: DetectOptions = {}) => detect(input, options(extra)),
    detectFile: (path: string, extra: DetectOptions = {}) => detectFile(path, options(extra)),
  };
  return self;
}

const verity = { detect, detectFile, new: create };

export default verity;
export { detect, detectFile };
export type { DetectOptions } from "./detect";
export type { ImageModel } from "./image";
export type { Input, Kind, Result, Signal } from "./types";
