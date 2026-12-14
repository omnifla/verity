import test from "node:test"
import assert from "node:assert/strict"
import { createServer } from "node:http"
import { createHash } from "node:crypto"
import { mkdtempSync, writeFileSync, readFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import verity from "../dist/index.js"
import { fetchModel, resolveModel, defaultImageModel } from "../dist/image.js"

const body = Buffer.from("not really onnx")
let hits = 0
const server = createServer((_, res) => (hits++, res.end(body)))
await new Promise((r) => server.listen(0, r))
const url = `http://127.0.0.1:${server.address().port}/m.onnx`
const model = { ...defaultImageModel, name: "fake", url, sha256: createHash("sha256").update(body).digest("hex") }
test.after(() => server.close())

test("fetchModel downloads once, then serves from the cache", async () => {
  const cacheDir = mkdtempSync(join(tmpdir(), "verity-"))
  const a = await fetchModel(model, { cacheDir })
  const before = hits
  assert.equal(await fetchModel(model, { cacheDir }), a)
  assert.equal(hits, before)
})

test("fetchModel rejects a download with the wrong sha256 and caches nothing", async () => {
  const cacheDir = mkdtempSync(join(tmpdir(), "verity-"))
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
  const cfg = { size: 224, resize: 256, mean: [0, 0, 0], std: [1, 1, 1], bias: 0, threshold: 0.5 }
  const repo = createServer((req, res) => {
    if (req.url === "/ok/verity.json") return res.end(JSON.stringify(cfg))
    if (req.url === "/bad/verity.json") return res.end(JSON.stringify({ size: "x" }))
    res.statusCode = 404
    res.end()
  })
  await new Promise((r) => repo.listen(0, r))
  const base = `http://127.0.0.1:${repo.address().port}`
  try {
    const m = await resolveModel(`${base}/ok`)
    assert.equal(m.url, `${base}/ok/model.onnx`)
    assert.equal(m.size, 224)
    await assert.rejects(resolveModel(`${base}/bad`), /invalid image model/)
    await assert.rejects(resolveModel(`${base}/none`), /404/)
    await assert.rejects(resolveModel("not-a-repo-id"), /owner\/repo/)
  } finally {
    repo.close()
  }
})

test("a cached file that fails its sha256 is downloaded again", async () => {
  const path = await fetchModel(model, { cacheDir: mkdtempSync(join(tmpdir(), "verity-")) })
  const other = mkdtempSync(join(tmpdir(), "verity-"))
  const planted = join(other, path.split(/[\\/]/).pop())
  writeFileSync(planted, "tampered")
  assert.equal(await fetchModel(model, { cacheDir: other }), planted)
  assert.deepEqual(readFileSync(planted), body)
})

test("concurrent fetchModel calls share one download", async () => {
  const cacheDir = mkdtempSync(join(tmpdir(), "verity-"))
  const before = hits
  await Promise.all(Array.from({ length: 5 }, () => fetchModel(model, { cacheDir })))
  assert.equal(hits - before, 1)
})

test("a download that announces more than the size limit is refused", async () => {
  const big = createServer((_, res) => {
    res.writeHead(200, { "content-length": String(2 ** 31) })
    res.flushHeaders()
  })
  await new Promise((r) => big.listen(0, r))
  try {
    const m = { ...model, name: "big", url: `http://127.0.0.1:${big.address().port}/m.onnx` }
    await assert.rejects(fetchModel(m, { cacheDir: mkdtempSync(join(tmpdir(), "verity-")) }), /larger than/)
  } finally {
    big.closeAllConnections()
    big.close()
  }
})

test("model configs with unusable numbers are rejected", async () => {
  for (const bad of [{ resize: 0 }, { size: 512, resize: 440 }, { std: [1, 0, 1] }, { mean: [0, NaN, 0] }, { threshold: 1 }, { bias: Infinity }, { sha256: "abc" }]) {
    await assert.rejects(resolveModel({ ...defaultImageModel, ...bad }), /invalid image model/, JSON.stringify(bad))
  }
  assert.equal(await resolveModel(defaultImageModel), defaultImageModel)
})

test("the text heuristic alone never decides a verdict", async () => {
  const text = "Short one. " + "This is a considerably longer sentence that keeps going for quite a few more words than the rest. ".repeat(2) + "Tiny. Another medium length sentence sits here. Yes. " + "Padding sentence number one is here to push the length up. ".repeat(3)
  const r = await verity.detect(text)
  assert.ok(r.signals.length > 0 && r.confidence > 0)
  assert.equal(r.verdict, "unknown")
})
