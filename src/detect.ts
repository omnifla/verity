import { combine } from "./combine";
import { sniff } from "./sniff";
import { detectText, detectSynthid, type SynthIDConfig } from "./text";
import { detectImage, detectImageModel, type ImageModel, type ImageModelOptions } from "./image";
import { detectAudio } from "./audio";
import { detectVideo } from "./video";
import type { Input, Result } from "./types";

export interface DetectOptions {
  synthid?: {
    tokenize: (text: string) => number[] | Promise<number[]>;
    config?: SynthIDConfig;
  };
  /** Run an ONNX classifier on images. `true` uses the default model. Downloads it on first use. */
  image?: ImageModelOptions & { model: ImageModel | string | true };
}

async function load(url: URL): Promise<Uint8Array> {
  if (url.protocol === "file:") {
    const { readFile } = await import("node:fs/promises");
    const { fileURLToPath } = await import("node:url");
    return new Uint8Array(await readFile(fileURLToPath(url)));
  }
  const res = await fetch(url);
  if (!res.ok)
    throw new Error(`verity: failed to fetch ${url.href} (${res.status})`);
  return new Uint8Array(await res.arrayBuffer());
}

export async function detect(
  input: Input,
  options: DetectOptions = {},
): Promise<Result> {
  if (typeof input === "string") {
    const signals = detectText(input);
    if (options.synthid) {
      const tokens = await options.synthid.tokenize(input);
      signals.push(...detectSynthid(tokens, options.synthid.config));
    }
    return combine("text", signals);
  }

  const bytes = input instanceof URL ? await load(input) : input;
  const kind = sniff(bytes);

  if (kind === "image") {
    const signals = detectImage(bytes);
    if (options.image) {
      const { model, ...rest } = options.image;
      signals.push(...(await detectImageModel(bytes, model === true ? undefined : model, rest)));
    }
    return combine(kind, signals);
  }
  if (kind === "audio") return combine(kind, detectAudio(bytes));
  if (kind === "video") return combine(kind, detectVideo(bytes));
  return combine("unknown", []);
}

export async function detectFile(
  path: string,
  options: DetectOptions = {},
): Promise<Result> {
  const { readFile } = await import("node:fs/promises");
  return detect(new Uint8Array(await readFile(path)), options);
}
