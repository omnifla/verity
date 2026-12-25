import { createHash, randomUUID } from "node:crypto";
import type { Signal } from "../types";

export interface ImageModel {
  name: string;
  url: string;
  /** Hex SHA-256 of the .onnx file. Downloads that don't match are rejected. */
  sha256?: string;
  /** Square input side the network expects. */
  size: number;
  /** Shorter side is resized to this before the center crop to `size`. */
  resize: number;
  mean: [number, number, number];
  std: [number, number, number];
  /** Output is one logit; score = sigmoid(logit + bias - logit(threshold)). */
  bias: number;
  /** Logit-space calibration point that maps to a score of 0.5. */
  threshold: number;
}

// INT8 build of the Sieve detector, MIT, 23.8 MB. Calibration (bias, threshold) is from the model card.
export const defaultImageModel: ImageModel = {
  name: "waterspy-sieve-ft1-int8",
  url: "https://huggingface.co/KabirAcharya/waterspy-sieve-ft1-int8/resolve/main/sieve-int8s.onnx",
  sha256: "0d6e0c52e1187aa68f54ce7e185c4bf4c5bb214889f937628ab9d0a4e9fc96b0",
  size: 384,
  resize: 440,
  mean: [0.485, 0.456, 0.406],
  std: [0.229, 0.224, 0.225],
  bias: 0.88,
  threshold: 0.65,
};

const configs = new Map<string, Promise<ImageModel>>();

/**
 * "owner/repo" (Hugging Face) or a base URL. Reads `verity.json` there: an ImageModel
 * whose `name` and `url` are optional (url defaults to `model.onnx` next to the json).
 * Objects are validated too, so every path into the model runs through the same checks.
 */
export async function resolveModel(
  model: ImageModel | string,
): Promise<ImageModel> {
  if (typeof model !== "string") return validate(model);
  let cached = configs.get(model);
  if (!cached) {
    cached = loadConfig(model).then(validate);
    cached.catch(() => configs.delete(model));
    configs.set(model, cached);
  }
  return cached;
}

function validate(m: ImageModel): ImageModel {
  const finite = (n: unknown): n is number =>
    typeof n === "number" && Number.isFinite(n);
  const triple = (v: unknown, ok: (n: number) => boolean) =>
    Array.isArray(v) && v.length === 3 && v.every((n) => finite(n) && ok(n));
  const good =
    typeof m.name === "string" &&
    typeof m.url === "string" &&
    Number.isInteger(m.size) &&
    m.size > 0 &&
    m.size <= 4096 &&
    Number.isInteger(m.resize) &&
    m.resize >= m.size &&
    m.resize <= 8192 &&
    finite(m.bias) &&
    finite(m.threshold) &&
    m.threshold > 0 &&
    m.threshold < 1 &&
    triple(m.mean, () => true) &&
    triple(m.std, (n) => n > 0) &&
    (m.sha256 === undefined || /^[0-9a-f]{64}$/i.test(m.sha256));
  if (!good) {
    throw new Error(
      `verity: invalid image model "${m.name}": needs integer size (1-4096) and resize (size to 8192), finite bias, threshold between 0 and 1, 3 finite mean values, 3 positive std values and a 64-hex sha256 if given`,
    );
  }
  return m;
}

async function loadConfig(id: string): Promise<ImageModel> {
  const isUrl = /^https?:\/\//.test(id);
  if (!isUrl && !/^[\w.-]+\/[\w.-]+$/.test(id)) {
    throw new Error(
      `verity: "${id}" is not an "owner/repo" id or an http(s) URL`,
    );
  }
  const base = new URL(
    isUrl ? id : `https://huggingface.co/${id}/resolve/main/`,
  );
  if (!base.pathname.endsWith("/")) base.pathname += "/";
  // a query can hold an access token: keep it for this host, never send it to another
  const resolve = (file: string) => {
    const url = new URL(file, base);
    if (url.origin === base.origin && !url.search) url.search = base.search;
    return url.href;
  };
  const c = JSON.parse(
    new TextDecoder().decode(
      await download(resolve("verity.json"), 1 << 20, 30_000),
    ),
  ) as Partial<ImageModel>;
  return {
    ...(c as ImageModel),
    name: c.name ?? id.replace(/^https?:\/\/|[?#].*$/g, ""),
    url: resolve(c.url ?? "model.onnx"),
  };
}

const MAX_MODEL_BYTES = 1 << 30;

/** Downloads into memory, giving up past `maxBytes` or `timeoutMs` (which covers reading the body too). */
export async function download(
  url: string,
  maxBytes: number,
  timeoutMs: number,
): Promise<Uint8Array> {
  const res = await fetch(url, { signal: AbortSignal.timeout(timeoutMs) });
  if (!res.ok)
    throw new Error(`verity: failed to download ${url} (${res.status})`);
  const tooBig = () =>
    new Error(
      `verity: ${url} is larger than ${maxBytes} bytes, refusing to download it`,
    );
  if (Number(res.headers.get("content-length")) > maxBytes) {
    await res.body?.cancel();
    throw tooBig();
  }
  const chunks: Uint8Array[] = [];
  let total = 0;
  for await (const chunk of res.body ?? []) {
    total += chunk.length;
    if (total > maxBytes) throw tooBig();
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

export interface ImageModelOptions {
  /** Where downloaded models are kept. Default: $VERITY_CACHE, else the OS user cache dir. */
  cacheDir?: string;
}

async function defaultCacheDir(): Promise<string> {
  const { join } = await import("node:path");
  const { homedir } = await import("node:os");
  const env = process.env;
  if (env.VERITY_CACHE) return env.VERITY_CACHE;
  if (process.platform === "win32")
    return join(
      env.LOCALAPPDATA ?? join(homedir(), "AppData", "Local"),
      "verity",
    );
  if (process.platform === "darwin")
    return join(homedir(), "Library", "Caches", "verity");
  return join(env.XDG_CACHE_HOME ?? join(homedir(), ".cache"), "verity");
}

// Includes the hash, so a load without a sha256 never vouches for one that has it.
const cacheKey = (path: string, model: ImageModel) =>
  `${path}:${model.sha256?.toLowerCase() ?? ""}`;
const verified = new Set<string>();
const inflight = new Map<string, Promise<string>>();

/** Returns the local path of the model, downloading it on first use. A cached file is re-checked against `sha256` once per process. */
export async function fetchModel(
  model: ImageModel,
  options: ImageModelOptions = {},
): Promise<string> {
  const { join } = await import("node:path");
  const dir = options.cacheDir ?? (await defaultCacheDir());
  // keyed by url so two models with the same filename can't collide
  const key = createHash("sha256").update(model.url).digest("hex").slice(0, 12);
  const path = join(dir, `${model.name.replace(/[^\w.-]/g, "_")}-${key}.onnx`);

  // no await between get and set, so concurrent callers share one download
  const id = cacheKey(path, model);
  let pending = inflight.get(id);
  if (!pending) {
    pending = ensure(model, dir, path).finally(() => inflight.delete(id));
    inflight.set(id, pending);
  }
  return pending;
}

const hashOk = (bytes: Uint8Array, model: ImageModel) =>
  !model.sha256 ||
  createHash("sha256").update(bytes).digest("hex") ===
    model.sha256.toLowerCase();

async function ensure(
  model: ImageModel,
  dir: string,
  path: string,
): Promise<string> {
  const { access, mkdir, readFile, rename, rm, writeFile } =
    await import("node:fs/promises");

  const id = cacheKey(path, model);
  const exists = () => access(path).then(() => true, () => false);
  if (verified.has(id) && (await exists())) return path;
  const cached = await readFile(path).catch(() => undefined);
  if (cached && hashOk(cached, model)) {
    verified.add(id);
    return path;
  }
  if (cached) await rm(path, { force: true }); // corrupt or tampered, download it again

  const bytes = await download(model.url, MAX_MODEL_BYTES, 300_000);
  if (!hashOk(bytes, model))
    throw new Error(
      `verity: ${model.url} does not match its expected sha256, refusing to use it`,
    );

  await mkdir(dir, { recursive: true });
  const tmp = `${path}.${randomUUID()}.tmp`;
  try {
    await writeFile(tmp, bytes);
    await rename(tmp, path);
  } catch (err) {
    await rm(tmp, { force: true });
    throw err;
  }
  verified.add(id);
  return path;
}

// The runtimes are optional peers, loaded by variable name so bundlers leave them alone.
async function optional(name: string, what: string): Promise<any> {
  try {
    return await import(name);
  } catch (cause: any) {
    throw new Error(
      cause?.code === "ERR_MODULE_NOT_FOUND"
        ? `verity: the image model needs "${name}" (${what}). Install it with: npm install ${name}`
        : `verity: could not load "${name}" (${what}), it may need reinstalling: ${cause?.message}`,
      { cause },
    );
  }
}

const sessions = new Map<string, Promise<any>>();

export async function detectImageModel(
  bytes: Uint8Array,
  modelOrId: ImageModel | string = defaultImageModel,
  options: ImageModelOptions = {},
): Promise<Signal[]> {
  const model = await resolveModel(modelOrId);
  const sharp = (await optional("sharp", "decodes the image")).default;
  const ort = await optional("onnxruntime-node", "runs the model");

  const path = await fetchModel(model, options);
  const id = cacheKey(path, model);
  let session = sessions.get(id);
  if (!session) {
    session = ort.InferenceSession.create(path).catch(async (err: unknown) => {
      // without a hash the file may be an error page saved as the model, so don't keep it
      if (!model.sha256) {
        const { rm } = await import("node:fs/promises");
        await rm(path, { force: true }).catch(() => {});
      }
      sessions.delete(id);
      throw err;
    }) as Promise<any>;
    sessions.set(id, session);
  }
  const s = await session;

  // "outside" leaves the long side unbounded (2000x1 became 880000x440), so very thin
  // images are center-cropped to 16:1 first. Everything else goes through untouched.
  // A file sharp can't decode gives no signal instead of rejecting detect().
  const decoded = await (async () => {
    const { width, height, orientation = 1 } = await sharp(bytes).metadata();
    const [w, h] = orientation >= 5 ? [height, width] : [width, height]; // as rotate() leaves it
    const max = 16 * Math.min(w, h);
    const image = sharp(bytes).rotate();
    if (Math.max(w, h) > max) {
      const [cw, ch] = [Math.min(w, max), Math.min(h, max)];
      image.extract({ left: (w - cw) >> 1, top: (h - ch) >> 1, width: cw, height: ch });
    }
    return image
      .flatten({ background: "#ffffff" })
      .toColorspace("srgb")
      .resize(model.resize, model.resize, { fit: "outside" })
      .raw()
      .toBuffer({ resolveWithObject: true });
  })().catch(() => null);
  if (!decoded) return [];
  const { data, info } = decoded;

  const n = model.size;
  const left = Math.floor((info.width - n) / 2);
  const top = Math.floor((info.height - n) / 2);
  const input = new Float32Array(3 * n * n);
  for (let y = 0; y < n; y++) {
    for (let x = 0; x < n; x++) {
      const src = ((top + y) * info.width + left + x) * info.channels;
      for (let c = 0; c < 3; c++) {
        input[c * n * n + y * n + x] =
          (data[src + c] / 255 - model.mean[c]!) / model.std[c]!;
      }
    }
  }

  const out = await s.run({
    [s.inputNames[0]]: new ort.Tensor("float32", input, [1, 3, n, n]),
  });
  const logit: number = out[s.outputNames[0]].data[0];
  if (!Number.isFinite(logit)) return []; // a broken model must not become a "human" verdict
  const shift = Math.log(model.threshold / (1 - model.threshold));
  const score = 1 / (1 + Math.exp(-(logit + model.bias - shift)));

  return [
    {
      detector: `image-model:${model.name}`,
      kind: "image",
      score: Math.round(score * 1000) / 1000,
      weight: 1,
      validated: true,
      evidence: `classifier ${model.name}, logit ${logit.toFixed(2)}`,
    },
  ];
}
