import test from "node:test"
import assert from "node:assert/strict"
import { mkdtempSync, openSync, writeSync, ftruncateSync, closeSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { detect, detectFile } from "../dist/index.js"

const kind = async (s) => (await detect(new Uint8Array(Buffer.from(s, "latin1")))).kind

test("detectFile reads a small file, and the ends of one over 2 GiB", async () => {
  const dir = mkdtempSync(join(tmpdir(), "verity-"))
  const path = join(dir, "clip.mp4")
  try {
    const fd = openSync(path, "w")
    writeSync(fd, '\0\0\0\x1cftypisom <a:b xmp:DigitalSourceType="trainedAlgorithmicMedia"/>')
    assert.equal((await detectFile(path)).verdict, "ai")
    ftruncateSync(fd, 2 ** 31 + 10) // only reserves the space, nothing is written
    closeSync(fd)
    assert.equal((await detectFile(path)).verdict, "ai")
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test("MP3 frames are audio, UTF-16 text is not", async () => {
  assert.equal(await kind("\xff\xfb\x90\x64" + "\0".repeat(12)), "audio")
  assert.equal(await kind("\xff\xfeh\0e\0l\0l\0o\0!\0"), "unknown")
})

test("QuickTime files without an ftyp are video, text with the same letters is not", async () => {
  for (const atom of ["moov", "mdat", "wide", "free", "skip"]) assert.equal(await kind(`\0\0\0\x08${atom}\0\0\0\0`), "video", atom)
  assert.equal(await kind("\x7f\0\0\0mdat\0\0\0\0"), "video") // a large mdat
  assert.equal(await kind("    mdat\0\0\0\0"), "video") // one whose size happens to be printable
  for (const word of ["free", "moov", "mdat"]) assert.equal(await kind(`The ${word} atom contains data`), "unknown", word)
})

test("ftyp files: AVIF, HEIC and CR3 are images, M4A and M4B are audio, the rest is video", async () => {
  for (const brand of ["avif", "avis", "heic", "heix", "mif1", "crx "]) assert.equal(await kind("\0\0\0\x1cftyp" + brand), "image", brand)
  for (const brand of ["M4A ", "M4B "]) assert.equal(await kind("\0\0\0\x1cftyp" + brand), "audio", brand)
  for (const brand of ["isom", "mp42", "qt  "]) assert.equal(await kind("\0\0\0\x1cftyp" + brand), "video", brand)
})
