import { combine } from "./combine";
import { WINDOW, windowed } from "./provenance";
import { sniff } from "./sniff";
import { detectText, detectSynthid, type SynthIDConfig } from "./text";
import { detectImage, detectImageModel, type ImageModel, type ImageModelOptions } from "./image";
import { download } from "./image/model";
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
  /** Let `detect()` load `URL` inputs. Off by default: an untrusted URL can reach your internal network or local files. */
  allowUrls?: boolean;
}

// shortcut: fixed limits for http(s) input, make them options if someone needs bigger or slower downloads.
const MAX_URL_BYTES = 256 * 1024 * 1024;
const URL_TIMEOUT_MS = 60_000;

async function readMedia(path: string): Promise<Uint8Array> {
  const { open } = await import("node:fs/promises");
  const file = await open(path);
  try {
    const { size } = await file.stat();
    if (size < 2 ** 31) return await file.readFile();
    // Node can't read 2 GiB at once. Only the first and last WINDOW are searched, so read those, with a gap between them.
    const bytes = new Uint8Array(WINDOW * 2 + 1);
    for (const [offset, position] of [[0, 0], [WINDOW + 1, size - WINDOW]] as const) {
      // one read can return less than asked, for example on a network drive
      for (let done = 0; done < WINDOW; ) {
        const { bytesRead } = await file.read(bytes, offset + done, WINDOW - done, position + done);
        if (!bytesRead) break;
        done += bytesRead;
      }
    }
    windowed.add(bytes);
    return bytes;
  } finally {
    await file.close();
  }
}

async function load(url: URL): Promise<Uint8Array> {
  if (url.protocol === "file:") {
    const { fileURLToPath } = await import("node:url");
    return readMedia(fileURLToPath(url));
  }
  return download(url.href, MAX_URL_BYTES, URL_TIMEOUT_MS);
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

  if (input instanceof URL && !options.allowUrls)
    throw new Error(
      "verity: URL input is off by default. Pass the bytes instead, or { allowUrls: true } if you trust the URL",
    );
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
  return detect(await readMedia(path), options);
}
