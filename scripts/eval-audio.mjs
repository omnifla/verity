// Scores Tamarillo's voice-deepfake-guard ONNX models on real vs AI speech, clean and degraded, and prints the
// numbers that decide whether an audio classifier is worth shipping. It is an experiment: verity has no audio model yet.
// Needs `npm run build`, onnxruntime-node and ffmpeg on PATH (it decodes and degrades the audio). Node 21+.
//   node scripts/eval-audio.mjs [--quick] [--model small|base|both] [--dir <cache>] [--real <dir> --fake <dir>]
// --real/--fake add your own clips as a third suite called "own".
import { spawnSync } from "node:child_process"
import { existsSync, mkdirSync, readdirSync, renameSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { fetchModel } from "../dist/image.js"

const args = process.argv.slice(2)
const arg = (name) => (args.includes(name) ? args[args.indexOf(name) + 1] : undefined)
const quick = args.includes("--quick")
const root = arg("--dir") ?? join(tmpdir(), "verity-eval-audio")
mkdirSync(join(root, "audio"), { recursive: true })

if (spawnSync("ffmpeg", ["-version"]).error) throw new Error("ffmpeg is not on PATH; the eval needs it to decode and degrade audio")
const ort = await import("onnxruntime-node").catch(() => {
  throw new Error("install onnxruntime-node first: npm install -D onnxruntime-node")
})

// sha256 values are the Hugging Face file hashes of onnx/model_quantized.onnx
const MODELS = {
  small: { name: "voice-deepfake-guard-small-en", temperature: 0.8897, sha256: "5ba7555670217617ac4fd842dfd97c71262118278d298ba38281b5a092fff122" },
  base: { name: "voice-deepfake-guard-base", temperature: 0.8652, sha256: "9e0c9347326aa6a90a5c7b784a524f5c5cb1cd801f258d3087579a08e7323198" },
}
const chosen = arg("--model") ?? "small"
const models = chosen === "both" ? ["small", "base"] : [chosen]

// ---- data ----
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
async function retry(fn) {
  for (let i = 0; i < 5; i++) {
    try {
      const v = await fn()
      if (v) return v
    } catch {}
    await sleep(2000 * (i + 1))
  }
  return null
}

// Each suite says how to read a row's real/fake label, because the datasets disagree on which number is which.
const PUBLIC = [
  {
    suite: "commercial-tts", // ElevenLabs, Amazon Polly, Hume and others vs YouTube speech. CC-BY-4.0
    dataset: "garystafford/deepfake-audio-detection", split: "train", rows: 1866, quota: quick ? 25 : 100,
    kind: (row, names) => (names[row.label] === "real" ? "real" : "fake"),
  },
  {
    suite: "unseen-kokoro", // LibriSpeech vs Kokoro-82M, a generator the model was not trained on. Apache-2.0
    dataset: "Tamarillo/voice-deepfake-codecs-2026", split: "ood_kokoro_test", rows: 800, quota: quick ? 25 : 100,
    kind: (row) => (row.label_text === "real" ? "real" : "fake"),
  },
]

// Rows carry either a download link or the file itself as base64.
async function audioBytes(audio) {
  if (audio?.bytes) return Buffer.from(audio.bytes, "base64")
  return retry(async () => {
    const res = await fetch(audio[0].src)
    return res.ok ? Buffer.from(await res.arrayBuffer()) : null
  })
}

async function download(spec) {
  const dir = join(root, "audio", spec.suite)
  mkdirSync(dir, { recursive: true })
  const have = { real: 0, fake: 0 }
  const picked = new Map() // path to label. The cache folder can also hold files from runs with other options
  let seed = 7
  const rnd = () => (seed = (seed * 1664525 + 1013904223) % 4294967296) / 4294967296
  for (let page = 0; page < 60 && (have.real < spec.quota || have.fake < spec.quota); page++) {
    const offset = Math.floor(rnd() * (spec.rows - 100))
    const url = `https://datasets-server.huggingface.co/rows?dataset=${spec.dataset}&config=default&split=${spec.split}&offset=${offset}&length=100`
    const body = await retry(async () => {
      const res = await fetch(url)
      return res.ok ? res.json() : null
    })
    if (!body) throw new Error(`could not fetch ${url}`)
    const names = body.features.find((f) => f.name === "label")?.type.names
    // the datasets are stored grouped by generator, so take only a few per page to cover many generators
    const taken = { real: 0, fake: 0 }
    const perPage = Math.ceil(spec.quota / 8)
    for (const { row_idx, row } of body.rows) {
      const kind = spec.kind(row, names)
      // row_idx is remote data: no path separators, or it could write outside dir
      const file = join(dir, `${kind}__${row_idx}.audio`.replace(/[^\w.-]/g, "_"))
      if (have[kind] >= spec.quota || taken[kind] >= perPage || picked.has(file)) continue
      if (!existsSync(file)) {
        const bytes = await audioBytes(row.audio)
        if (!bytes) continue
        writeFileSync(`${file}.tmp`, bytes) // renamed when complete, so an interrupted run leaves no broken clip
        renameSync(`${file}.tmp`, file)
      }
      picked.set(file, kind)
      have[kind]++
      taken[kind]++
    }
    console.log(`${spec.suite}: ${have.real} real, ${have.fake} fake`)
  }
  return [...picked].map(([path, label]) => ({ path, label }))
}

const suites = []
for (const spec of PUBLIC) suites.push({ suite: spec.suite, files: await download(spec) })
if (arg("--real") || arg("--fake")) {
  const own = []
  for (const [label, dir] of [["real", arg("--real")], ["fake", arg("--fake")]]) {
    if (dir) for (const f of readdirSync(dir)) own.push({ path: join(dir, f), label })
  }
  suites.push({ suite: "own", files: own })
}

// ---- audio ----
const SR = 16000
const WINDOW = 4 * SR // the model card benchmarks a 4 s maximum window
const ffmpeg = (input, opts, data) => {
  const r = spawnSync("ffmpeg", ["-v", "error", "-i", input, ...opts, "pipe:1"], { input: data, maxBuffer: 1 << 30 })
  if (r.status !== 0) throw new Error(`ffmpeg failed: ${r.stderr}`)
  return r.stdout
}
const ffPipe = (data, opts) => ffmpeg("pipe:0", opts, data)
const PCM = ["-ac", "1", "-ar", String(SR), "-f", "f32le"]

// Each condition re-encodes the whole clip, then it is decoded to 16 kHz mono floats. phone is G.711 mu-law at 8 kHz,
// the narrowband telephone channel; compressed is a 32 kbps mono MP3, like a voice message or a small web upload.
// shortcut: these are proxies, not real VoIP codecs (Opus, AMR); add those if the proxies look promising.
const CONDITIONS = {
  clean: (path) => ffmpeg(path, PCM),
  phone: (path) => ffPipe(ffmpeg(path, ["-ac", "1", "-ar", "8000", "-c:a", "pcm_mulaw", "-f", "wav"]), PCM),
  compressed: (path) => ffPipe(ffmpeg(path, ["-ac", "1", "-ar", String(SR), "-c:a", "libmp3lame", "-b:a", "32k", "-f", "mp3"]), PCM),
}

function window(buf) {
  const all = new Float32Array(buf.buffer, buf.byteOffset, Math.floor(buf.byteLength / 4))
  if (all.length < SR) return null // under 1 s, which the card says the model can't handle
  const start = Math.max(0, Math.floor((all.length - WINDOW) / 2))
  const w = Float32Array.from(all.subarray(start, start + WINDOW))
  const mean = w.reduce((a, b) => a + b, 0) / w.length
  const variance = w.reduce((a, b) => a + (b - mean) ** 2, 0) / w.length
  const sd = Math.sqrt(variance + 1e-7)
  return w.map((v) => (v - mean) / sd)
}

// ---- scoring ----
function metrics(rows) {
  const real = rows.filter((r) => r.label === "real").map((r) => r.p)
  const fake = rows.filter((r) => r.label === "fake").map((r) => r.p)
  const out = { real: real.length, fake: fake.length }
  const at = (t) => `${((100 * real.filter((p) => p < t).length) / real.length).toFixed(0)}/${((100 * fake.filter((p) => p >= t).length) / fake.length).toFixed(0)}`
  out.t50 = at(0.5)
  out.t90 = at(0.9)
  out.t99 = at(0.99)
  let wins = 0
  for (const f of fake) for (const r of real) wins += f > r ? 1 : f === r ? 0.5 : 0
  out.auc = (wins / (fake.length * real.length)).toFixed(3)
  // the cut-off that passes 99% of real clips, picked on this same data, so it flatters the model
  const sorted = [...real].sort((a, b) => a - b)
  const cut = sorted[Math.ceil(0.99 * sorted.length) - 1]
  out.t1fpr = `${((100 * fake.filter((p) => p > cut).length) / fake.length).toFixed(0)}`
  // equal error rate: sweep every score as a cut-off, keep the one where the two error rates are closest
  let best = { gap: 2, eer: 1 }
  for (const t of [...real, ...fake].sort((a, b) => a - b)) {
    const fpr = real.filter((p) => p >= t).length / real.length
    const fnr = fake.filter((p) => p < t).length / fake.length
    if (Math.abs(fpr - fnr) < best.gap) best = { gap: Math.abs(fpr - fnr), eer: (fpr + fnr) / 2 }
  }
  out.eer = (100 * best.eer).toFixed(1)
  return out
}

for (const key of models) {
  const m = MODELS[key]
  const path = await fetchModel(
    { name: m.name, url: `https://huggingface.co/Tamarillo/${m.name}/resolve/main/onnx/model_quantized.onnx`, sha256: m.sha256 },
    { cacheDir: join(root, "models") },
  )
  const session = await ort.InferenceSession.create(path)
  const run = async (w) => {
    const out = await session.run({ [session.inputNames[0]]: new ort.Tensor("float32", w, [1, w.length]) })
    const [fake, real] = out[session.outputNames[0]].data // index 0 is fake, 1 is real
    const a = fake / m.temperature
    const b = real / m.temperature
    return 1 / (1 + Math.exp(b - a)) // softmax over two logits = P(fake)
  }

  console.log(`\n== ${m.name} (INT8)`)
  console.log("real passed % / fakes caught % at P(fake) cut-offs 0.5, 0.9, 0.99. 'caught at 1% FPR' tunes the cut-off on the same data.\n")
  console.log(["suite".padEnd(15), "condition".padEnd(11), "real".padStart(4), "fake".padStart(4), "EER%".padStart(5), "AUC".padStart(6), "0.5".padStart(8), "0.9".padStart(8), "0.99".padStart(8), "caught@1%FPR".padStart(13)].join(" "))
  for (const { suite, files } of suites) {
    for (const [cond, degrade] of Object.entries(CONDITIONS)) {
      const rows = []
      let skipped = 0
      for (const f of files) {
        let w
        try {
          w = window(degrade(f.path))
        } catch (e) {
          console.log(`  skipped ${f.path}: ${String(e.message).slice(0, 80)}`)
        }
        if (!w) skipped++
        else rows.push({ label: f.label, p: await run(w) })
      }
      if (!rows.some((r) => r.label === "real") || !rows.some((r) => r.label === "fake")) continue
      const s = metrics(rows)
      console.log([suite.padEnd(15), cond.padEnd(11), String(s.real).padStart(4), String(s.fake).padStart(4), s.eer.padStart(5), s.auc.padStart(6), s.t50.padStart(8), s.t90.padStart(8), s.t99.padStart(8), s.t1fpr.padStart(13)].join(" ") + (skipped ? `  (${skipped} under 1 s skipped)` : ""))
    }
  }
}
