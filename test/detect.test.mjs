import test from "node:test"
import assert from "node:assert/strict"
import { open } from "node:fs/promises"
import { mkdtempSync, openSync, writeSync, ftruncateSync, closeSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { detect, detectFile } from "../dist/index.js"

const kind = async (s) => (await detect(new Uint8Array(Buffer.from(s, "latin1")))).kind

test("detectFile reads a small file, and the ends of one over 2 GiB", async () => {
  const dir = mkdtempSync(join(tmpdir(), "verity-"))
  const path = join(dir, "clip.mp4")
  const fd = openSync(path, "w")
  try {
    writeSync(fd, '\0\0\0\x1cftypisom <a:b xmp:DigitalSourceType="trainedAlgorithmicMedia"/>')
    assert.equal((await detectFile(path)).verdict, "ai")
    ftruncateSync(fd, 2 ** 31 + 10) // only reserves the space, nothing is written
    assert.equal((await detectFile(path)).verdict, "ai")
  } finally {
    closeSync(fd)
    rmSync(dir, { recursive: true, force: true })
  }
})

test("a label at the end of a file over 2 GiB is found, even when reads come back short", async (t) => {
  const size = 2 ** 31 + 10
  const label = Buffer.from('<a:b xmp:DigitalSourceType="trainedAlgorithmicMedia"/>')
  let head
  // a simulated file: writing a real one this big is slow
  const handle = await open(new URL(import.meta.url))
  const proto = Object.getPrototypeOf(handle)
  await handle.close()
  t.mock.method(proto, "stat", async () => ({ size }))
  t.mock.method(proto, "read", async (buffer, offset, length, position) => {
    const bytesRead = Math.min(length, 1 << 20, size - position)
    const out = buffer.subarray(offset, offset + bytesRead)
    for (const [data, at] of [[head, 0], [label, size - label.length]])
      for (let i = 0; i < data.length; i++) if (at + i >= position && at + i < position + bytesRead) out[at + i - position] = data[i]
    return { bytesRead, buffer }
  })
  const heads = { mp4: "\0\0\0\x1cftypisom", png: "\x89PNG\r\n\x1a\n\x7f\0\0\0IDAT" }
  for (const [name, bytes] of Object.entries(heads)) {
    head = Buffer.from(bytes, "latin1")
    assert.equal((await detectFile(new URL(import.meta.url))).verdict, "ai", name)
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
