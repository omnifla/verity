import test from "node:test"
import assert from "node:assert/strict"
import { detect } from "../dist/index.js"

const kind = async (s) => (await detect(new Uint8Array(Buffer.from(s, "latin1")))).kind

test("ftyp files: AVIF, HEIC and CR3 are images, M4A and M4B are audio, the rest is video", async () => {
  for (const brand of ["avif", "avis", "heic", "heix", "mif1", "crx "]) assert.equal(await kind("\0\0\0\x1cftyp" + brand), "image", brand)
  for (const brand of ["M4A ", "M4B "]) assert.equal(await kind("\0\0\0\x1cftyp" + brand), "audio", brand)
  for (const brand of ["isom", "mp42", "qt  "]) assert.equal(await kind("\0\0\0\x1cftyp" + brand), "video", brand)
})
