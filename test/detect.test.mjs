import test from "node:test"
import assert from "node:assert/strict"
import { detect } from "../dist/index.js"

const kind = async (s) => (await detect(new Uint8Array(Buffer.from(s, "latin1")))).kind

test("QuickTime files without an ftyp are video, text with the same letters is not", async () => {
  for (const atom of ["moov", "mdat", "wide", "free", "skip"]) assert.equal(await kind(`\0\0\0\x08${atom}\0\0\0\0`), "video", atom)
  assert.equal(await kind("\x7f\0\0\0mdat\0\0\0\0"), "video") // a large mdat
  assert.equal(await kind("The free software"), "unknown")
})

test("ftyp files: AVIF, HEIC and CR3 are images, M4A and M4B are audio, the rest is video", async () => {
  for (const brand of ["avif", "avis", "heic", "heix", "mif1", "crx "]) assert.equal(await kind("\0\0\0\x1cftyp" + brand), "image", brand)
  for (const brand of ["M4A ", "M4B "]) assert.equal(await kind("\0\0\0\x1cftyp" + brand), "audio", brand)
  for (const brand of ["isom", "mp42", "qt  "]) assert.equal(await kind("\0\0\0\x1cftyp" + brand), "video", brand)
})
