import test from "node:test"
import assert from "node:assert/strict"
import { createServer } from "node:http"
import { createHash } from "node:crypto"
import fsp from "node:fs/promises"
import { syncBuiltinESMExports } from "node:module"
import { cpSync, rmSync, mkdirSync, mkdtempSync, writeFileSync, readFileSync, readdirSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { fileURLToPath, pathToFileURL } from "node:url"
import verity from "../dist/index.js"
import { detectImageModel, fetchModel, resolveModel, defaultImageModel } from "../dist/image.js"

const root = mkdtempSync(join(tmpdir(), "verity-"))
const tempDir = () => mkdtempSync(join(root, "t-"))
test.after(() => rmSync(root, { recursive: true, force: true, maxRetries: 5 }))

const body = Buffer.from("not really onnx")
const routes = { "/m.onnx": body, "/bad/verity.json": '{"size":"x"}' }
let hits = 0
const server = createServer((req, res) => {
  hits++
  if (req.url.startsWith("/big")) return res.writeHead(200, { "content-length": String(2 ** 31) }).flushHeaders()
  const data = routes[req.url.split("?")[0]]
  res.writeHead(data ? 200 : 404).end(data)
})
await new Promise((r) => server.listen(0, r))
const base = `http://127.0.0.1:${server.address().port}`
const url = `${base}/m.onnx`
const model = { ...defaultImageModel, name: "fake", url, sha256: createHash("sha256").update(body).digest("hex") }
test.after(() => (server.closeAllConnections(), server.close()))

test("fetchModel downloads once, then serves from the cache", async () => {
  const cacheDir = tempDir()
  const a = await fetchModel(model, { cacheDir })
  const before = hits
  assert.equal(await fetchModel(model, { cacheDir }), a)
  assert.equal(hits, before)
})

test("a verified model is not read again, but is downloaded again if deleted", async (t) => {
  const cacheDir = tempDir()
  const path = await fetchModel(model, { cacheDir })
  const read = t.mock.method(fsp, "readFile")
  syncBuiltinESMExports()
  await fetchModel(model, { cacheDir })
  assert.equal(read.mock.callCount(), 0)
  t.mock.restoreAll()
  syncBuiltinESMExports()
  rmSync(path)
  await fetchModel(model, { cacheDir })
  assert.deepEqual(readFileSync(path), body)
})

test("fetchModel rejects a download with the wrong sha256 and caches nothing", async () => {
  const cacheDir = tempDir()
  const bad = { ...model, sha256: "00".repeat(32) }
  await assert.rejects(fetchModel(bad, { cacheDir }), /sha256/)
  hits = 0
  await assert.rejects(fetchModel(bad, { cacheDir }), /sha256/)
  assert.equal(hits, 1)
})

test("verity.new() runs the model only once model is set", async () => {
  const v = verity.new()
  assert.equal(v.model, undefined)
  const png = Uint8Array.from(Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGNgYGD4DwABBAEAwS2OUAAAAABJRU5ErkJggg==", "base64"))
  assert.equal((await v.detect(png)).verdict, "unknown")
  v.model = { ...model, url: url + "?missing" , sha256: "00".repeat(32) }
  await assert.rejects(v.detect(png), /sha256|install/)
})

test("a model id resolves through verity.json, with url relative to it", async () => {
  routes["/ok/verity.json"] = JSON.stringify({ size: 224, resize: 256, mean: [0, 0, 0], std: [1, 1, 1], bias: 0, threshold: 0.5 })
  const m = await resolveModel(`${base}/ok`)
  assert.equal(m.url, `${base}/ok/model.onnx`)
  assert.equal(m.size, 224)
  await assert.rejects(resolveModel(`${base}/bad`), /invalid image model/)
  await assert.rejects(resolveModel(`${base}/none`), /404/)
  await assert.rejects(resolveModel("not-a-repo-id"), /owner\/repo/)
})

test("a model URL keeps its query, but does not send it to another host", async () => {
  const cfg = { size: 224, resize: 256, mean: [0, 0, 0], std: [1, 1, 1], bias: 0, threshold: 0.5 }
  routes["/q/verity.json"] = JSON.stringify(cfg)
  const m = await resolveModel(`${base}/q?token=x`)
  assert.equal(m.url, `${base}/q/model.onnx?token=x`)
  assert.doesNotMatch(m.name, /token/) // the name ends up in file names and evidence
  routes["/q2/verity.json"] = JSON.stringify({ ...cfg, url: "https://example.com/m.onnx" })
  assert.equal((await resolveModel(`${base}/q2?token=x`)).url, "https://example.com/m.onnx")
})

test("a cached file that fails its sha256 is downloaded again", async () => {
  const path = await fetchModel(model, { cacheDir: tempDir() })
  const other = tempDir()
  const planted = join(other, path.split(/[\\/]/).pop())
  writeFileSync(planted, "tampered")
  assert.equal(await fetchModel(model, { cacheDir: other }), planted)
  assert.deepEqual(readFileSync(planted), body)
})

test("a wrong sha256 is rejected even after or during a load without one", async () => {
  const cacheDir = tempDir()
  const open = { ...model, sha256: undefined }
  const bad = { ...model, sha256: "00".repeat(32) }
  const first = fetchModel(open, { cacheDir })
  await assert.rejects(fetchModel(bad, { cacheDir }), /sha256/)
  await first
  await fetchModel(open, { cacheDir })
  await assert.rejects(fetchModel(bad, { cacheDir }), /sha256/)
})

test("models with the same URL but another sha256 do not share a file", async () => {
  const cacheDir = tempDir()
  const load = (data, pinned) => {
    routes["/moving.onnx"] = Buffer.from(data)
    const sha256 = pinned ? createHash("sha256").update(data).digest("hex") : undefined
    return fetchModel({ ...model, url: `${base}/moving.onnx`, sha256 }, { cacheDir })
  }
  const a = await load("A", true)
  await load("B", true)
  await load("C", false)
  assert.equal(await load("A", true), a)
  assert.equal(readFileSync(a, "utf8"), "A")
})

test("download errors do not show the URL's query, which can hold a token", async () => {
  const clean = (e) => /127\.0\.0\.1/.test(e.message) && !/secret/.test(e.message)
  for (const path of ["/none", "/big", "/m.onnx"]) {
    const m = { ...model, url: `${base}${path}?token=secret`, sha256: "00".repeat(32) }
    await assert.rejects(fetchModel(m, { cacheDir: tempDir() }), clean, path)
  }
})

test("concurrent fetchModel calls share one download", async () => {
  const cacheDir = tempDir()
  const before = hits
  await Promise.all(Array.from({ length: 5 }, () => fetchModel(model, { cacheDir })))
  assert.equal(hits - before, 1)
})

test("a download that announces more than the size limit is refused", async () => {
  const m = { ...model, name: "big", url: `${base}/big` }
  await assert.rejects(fetchModel(m, { cacheDir: tempDir() }), /larger than/)
})

test("model configs with unusable numbers are rejected", async () => {
  for (const bad of [{ resize: 0 }, { size: 512, resize: 440 }, { std: [1, 0, 1] }, { mean: [0, NaN, 0] }, { threshold: 1 }, { bias: Infinity }, { sha256: "abc" }]) {
    await assert.rejects(resolveModel({ ...defaultImageModel, ...bad }), /invalid image model/, JSON.stringify(bad))
  }
  assert.equal(await resolveModel(defaultImageModel), defaultImageModel)
})

test("a runtime that is installed but broken is not reported as missing", async () => {
  const detectWith = async (sharpSource) => {
    const dir = tempDir()
    cpSync(fileURLToPath(new URL("../dist", import.meta.url)), join(dir, "dist"), { recursive: true })
    writeFileSync(join(dir, "package.json"), '{"type":"module"}')
    if (sharpSource) {
      mkdirSync(join(dir, "node_modules", "sharp"), { recursive: true })
      writeFileSync(join(dir, "node_modules", "sharp", "index.js"), sharpSource)
    }
    const copy = await import(pathToFileURL(join(dir, "dist", "image.js")).href)
    return copy.detectImageModel(new Uint8Array(12), model)
  }
  await assert.rejects(detectWith(), /needs "sharp".*npm install sharp/)
  await assert.rejects(detectWith('throw new Error("bad native binary")'), (e) => /could not load "sharp"/.test(e.message) && /bad native binary/.test(e.cause.message))
})

const runtimes = await Promise.all([import("sharp"), import("onnxruntime-node")]).catch(() => null)

const skip = !runtimes && "needs sharp and onnxruntime-node"

// Smallest runnable ONNX model, as raw protobuf: y = ReduceMean(x), x is float [1,3,4,4].
{
  const f = (n, v) => (typeof v === "number" ? [n << 3, v] : [(n << 3) | 2, v.length, ...Buffer.from(v)])
  const value = (name, dims) => [...f(1, name), ...f(2, f(1, [...f(1, 1), ...f(2, dims.flatMap((d) => f(1, f(1, d))))]))]
  const node = [...f(1, "x"), ...f(2, "y"), ...f(4, "ReduceMean")]
  const graph = [...f(1, node), ...f(2, "g"), ...f(11, value("x", [1, 3, 4, 4])), ...f(12, value("y", [1, 1, 1, 1]))]
  routes["/tiny.onnx"] = Buffer.from([...f(1, 7), ...f(7, graph), ...f(8, f(2, 13))])
}
const tiny = { ...defaultImageModel, name: "tiny", url: `${base}/tiny.onnx`, sha256: undefined, size: 4, resize: 440 }
const sharp = runtimes?.[0].default
const png = (width, height) => sharp({ create: { width, height, channels: 3, background: "#777" } }).png().toBuffer()

test("a model that outputs NaN gives no signal instead of a human verdict", { skip }, async () => {
  const cacheDir = tempDir()
  const broken = { ...tiny, mean: [1e300, -1e300, 0] } // overflows to -Infinity and Infinity, which average to NaN
  const r = await verity.detect(await png(8, 8), { image: { model: broken, cacheDir } })
  assert.equal(r.verdict, "unknown")
  assert.deepEqual(r.signals, [])
})

test("a bad download without a sha256 is not kept", { skip }, async () => {
  const cacheDir = tempDir()
  const flaky = { ...tiny, name: "flaky", url: `${base}/flaky.onnx` }
  routes["/flaky.onnx"] = "<html>try again later</html>"
  await assert.rejects(detectImageModel(await png(8, 8), flaky, { cacheDir }))
  routes["/flaky.onnx"] = routes["/tiny.onnx"]
  assert.equal((await detectImageModel(await png(8, 8), flaky, { cacheDir })).length, 1)
})

test("a per-call image option keeps the cacheDir from verity.new()", { skip }, async () => {
  const cacheDir = tempDir()
  const own = tempDir()
  const v = verity.new({ cacheDir })
  await v.detect(await png(8, 8), { image: { model: tiny } })
  assert.equal(readdirSync(cacheDir).length, 1)
  await v.detect(await png(8, 8), { image: { model: tiny, cacheDir: own } })
  assert.equal(readdirSync(own).length, 1)
})

test("a very thin image is not scaled up into a huge one", { skip }, async () => {
  const cacheDir = tempDir()
  await detectImageModel(await png(8, 8), tiny, { cacheDir }) // load the runtimes before measuring
  // EXIF orientation 6 swaps width and height, so the crop must use the rotated size
  const rotated = await sharp(await png(2000, 3)).jpeg().withMetadata({ orientation: 6 }).toBuffer()
  const cases = { "2000x1": await png(2000, 1), "1x2000": await png(1, 2000), "100000x1": await png(100000, 1), "1x100000": await png(1, 100000), rotated }
  for (const [name, bytes] of Object.entries(cases)) {
    const before = process.resourceUsage().maxRSS // KiB
    const [signal] = await detectImageModel(bytes, tiny, { cacheDir })
    assert.ok(signal.score >= 0 && signal.score <= 1)
    assert.ok(process.resourceUsage().maxRSS - before < 256 * 1024, `${name} used over 256 MB`)
  }
})

test("the text heuristic alone never decides a verdict", async () => {
  const text = "Short one. " + "This is a considerably longer sentence that keeps going for quite a few more words than the rest. ".repeat(2) + "Tiny. Another medium length sentence sits here. Yes. " + "Padding sentence number one is here to push the length up. ".repeat(3)
  const r = await verity.detect(text)
  assert.ok(r.signals.length > 0 && r.confidence > 0)
  assert.equal(r.verdict, "unknown")
})
