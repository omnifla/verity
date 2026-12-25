import test from "node:test"
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import verity from "../dist/index.js"
import { mt19937, computeGValues, scoreSynthid, detectSynthid, synthidDemoConfig } from "../dist/text.js"

const { cases } = JSON.parse(readFileSync(new URL("./fixtures/synthid.json", import.meta.url), "utf8"))

test("mt19937 matches seed 0 reference outputs", () => {
  const next = mt19937(0)
  assert.equal(next(), 2357136044)
  assert.equal(next(), 2546248239)
})

for (const c of cases) {
  test(`g-values and score match reference: ${c.name}`, () => {
    const config = { ...synthidDemoConfig, eosTokenId: c.eos ?? undefined }
    const { g, positions, depth } = computeGValues(c.tokens, config)
    assert.equal(positions, c.g.length)
    for (let i = 0; i < positions; i++) {
      assert.equal(Array.from(g.subarray(i * depth, (i + 1) * depth)).join(""), c.g[i])
    }
    const score = scoreSynthid(c.tokens, config)
    assert.equal(score.positions, c.expected.positions)
    assert.ok(Math.abs(score.meanG - c.expected.meanG) < 1e-12)
    assert.ok(Math.abs(score.z - c.expected.z) < 1e-9)
  })
}

test("flags watermarked tokens only", () => {
  const byName = Object.fromEntries(cases.map((c) => [c.name, c.tokens]))
  assert.equal(detectSynthid(byName.watermarked).length, 1)
  assert.equal(detectSynthid(byName.plain).length, 0)
  assert.equal(detectSynthid(byName.repeated).length, 0)
})

test("finds the watermark in a real answer generated on a GPU", () => {
  const { keys, tokens } = JSON.parse(readFileSync(new URL("./fixtures/synthid-qwen.json", import.meta.url), "utf8"))
  const config = { ...synthidDemoConfig, keys }
  assert.equal(detectSynthid(tokens, config).length, 1)
  assert.equal(detectSynthid(tokens, { ...config, samplingTableDevice: "cuda" }).length, 1)
  assert.equal(detectSynthid(tokens, { ...config, samplingTableDevice: "cpu" }).length, 0)
  assert.equal(detectSynthid(tokens).length, 0) // wrong keys
})

test("long repeated text without a watermark is not flagged", () => {
  const next = mt19937(57)
  const block = Array.from({ length: 1100 }, () => next() % 150000)
  const tokens = Array(20).fill(block).flat()
  assert.ok(scoreSynthid(tokens).z > 4) // z alone would flag it
  assert.deepEqual(detectSynthid(tokens), [])
})

test("verity.detect combines synthid via tokenize option", async () => {
  const tokens = cases.find((c) => c.name === "watermarked").tokens
  const result = await verity.detect("any text", { synthid: { tokenize: () => tokens } })
  assert.equal(result.verdict, "ai")
  assert.ok(result.confidence > 0.9)
  assert.equal(result.signals[0].detector, "synthid-text")
})