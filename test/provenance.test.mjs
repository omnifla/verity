import test from "node:test"
import assert from "node:assert/strict"
import { detectImage as one } from "../dist/image.js"
import { detect } from "../dist/index.js"

const A = (s) => Buffer.from(s, "latin1")
const URI = "http://cv.iptc.org/newscodes/digitalsourcetype/"

function png(...chunks) {
  const out = [Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])]
  for (const [type, data] of [...chunks, ["IEND", ""]]) {
    const body = A(data)
    const len = Buffer.alloc(4)
    len.writeUInt32BE(body.length)
    out.push(len, A(type), body, Buffer.alloc(4)) // CRC is not checked
  }
  return new Uint8Array(Buffer.concat(out))
}

function jpeg(...segments) {
  const out = [Buffer.from([0xff, 0xd8])]
  for (const [marker, data] of segments) {
    const body = A(data)
    const len = Buffer.alloc(2)
    len.writeUInt16BE(body.length + 2)
    out.push(Buffer.from([0xff, marker]), len, body)
  }
  out.push(Buffer.from([0xff, 0xda, 0x00, 0x02]), A("scan data " + URI + "trainedAlgorithmicMedia"), Buffer.from([0xff, 0xd9]))
  return new Uint8Array(Buffer.concat(out))
}

const itxt = (xmp, flag = "\0") => ["iTXt", `XML:com.adobe.xmp\0${flag}\0\0\0${xmp}`]
const xmpAttr = (v) => `<x:xmpmeta><rdf:RDF><rdf:Description Iptc4xmpExt:DigitalSourceType="${v}"/></rdf:RDF></x:xmpmeta>`
const xmpElem = (v) => `<rdf:Description><Iptc4xmpExt:DigitalSourceType>${v}</Iptc4xmpExt:DigitalSourceType></rdf:Description>`
const xmpRes = (v) => `<rdf:Description><Iptc4xmpExt:DigitalSourceType rdf:resource="${v}"/></rdf:Description>`
const cbor = (value) => {
  const head = value.length < 24 ? String.fromCharCode(0x60 + value.length) : "\x78" + String.fromCharCode(value.length)
  return "\x71digitalSourceType" + head + value
}
const manifest = (value) => `\0\0\0\x20jumbc2pa\0\0\0\x20jumdc2ma${value ? cbor(value) : ""}`
const XMP_NS = "http://ns.adobe.com/xap/1.0/\0"
const jumbf = (m) => "JP\0\x01\0\0\0\x01" + m

test("PNG: XMP DigitalSourceType in attribute, element and resource form", () => {
  for (const x of [xmpAttr(URI + "trainedAlgorithmicMedia"), xmpElem(URI + "trainedAlgorithmicMedia"), xmpRes(URI + "trainedAlgorithmicMedia")]) {
    const [s] = one(png(["IHDR", "x"], itxt(x), ["IDAT", "y"]))
    assert.equal(s.score, 0.98)
    assert.equal(s.validated, true)
    assert.match(s.evidence, /in XMP/)
  }
})

test("PNG: C2PA manifest value, long URI and short bare form", () => {
  assert.equal(one(png(["caBX", manifest(URI + "compositeWithTrainedAlgorithmicMedia")]))[0].score, 0.9)
  const [s] = one(png(["caBX", manifest("trainedAlgorithmicMedia")]))
  assert.equal(s.score, 0.98)
  assert.match(s.evidence, /C2PA manifest/)
})

test("algorithmicMedia is not AI, trainedAlgorithmicMedia is", async () => {
  const gif = (v) => new Uint8Array(A("GIF89a...." + xmpAttr(URI + v)))
  for (const file of [(v) => png(itxt(xmpAttr(URI + v))), (v) => png(["caBX", manifest(v)]), gif]) {
    assert.equal((await detect(file("algorithmicMedia"))).verdict, "unknown")
    assert.equal((await detect(file("trainedAlgorithmicMedia"))).verdict, "ai")
  }
})

test("PNG: a manifest without an AI source type is a weightless signal", () => {
  const [s] = one(png(["caBX", manifest(URI + "digitalCapture")]))
  assert.equal(s.weight, 0)
})

test("PNG: the marker outside its field does not count", () => {
  const m = URI + "trainedAlgorithmicMedia"
  assert.deepEqual(one(png(["tEXt", `Comment\0${m}`])), [])
  assert.deepEqual(one(png(["IDAT", m])), [])
  assert.deepEqual(one(png(itxt(`<dc:description>mentions ${m} in prose</dc:description>`))), [])
  assert.deepEqual(one(png(itxt(xmpAttr(m), "\x01"))), []) // compressed XMP is skipped
  assert.deepEqual(one(png(itxt(xmpAttr(URI + "nottrainedAlgorithmicMedia")))), [])
})

test("PNG: a truncated file does not throw", () => {
  const full = png(itxt(xmpAttr(URI + "trainedAlgorithmicMedia")))
  for (let n = 0; n < full.length; n++) assert.doesNotThrow(() => one(full.subarray(0, n)), `cut at ${n}`)
})

test("XMP built to make the parser backtrack is read quickly", () => {
  const n = 200_000
  for (const xmp of ["a".repeat(n), "<a:DigitalSourceType>x" + " ".repeat(n), "<a:DigitalSourceType ".repeat(n / 20)]) {
    const start = performance.now()
    assert.deepEqual(one(png(itxt(xmp))), [])
    assert.ok(performance.now() - start < 1000, xmp.slice(0, 25)) // took 7 to 60 seconds before the fix
  }
})

test("PNG: a metadata chunk too big for a string is skipped", () => {
  const big = new Uint8Array(2 ** 29 + 100)
  big.set(png(["caBX", ""]).subarray(0, 16))
  new DataView(big.buffer).setUint32(8, 2 ** 29)
  assert.deepEqual(one(big), [])
})

test("JPEG: XMP in APP1 and the manifest in APP11", () => {
  const m = URI + "trainedAlgorithmicMedia"
  assert.equal(one(jpeg([0xe1, XMP_NS + xmpAttr(m)]))[0].score, 0.98)
  assert.equal(one(jpeg([0xe1, XMP_NS + xmpElem(m)]))[0].score, 0.98)
  const [s] = one(jpeg([0xeb, jumbf(manifest(m))]))
  assert.equal(s.score, 0.98)
  assert.match(s.evidence, /C2PA manifest/)
})

test("JPEG: the marker outside its field, or after the scan, does not count", () => {
  const m = URI + "trainedAlgorithmicMedia"
  assert.deepEqual(one(jpeg([0xfe, m])), []) // COM segment, and the scan data holds it too
  assert.deepEqual(one(jpeg([0xe1, "Exif\0\0" + m])), [])
  assert.deepEqual(one(jpeg([0xe1, xmpAttr(m)])), []) // APP1 without the XMP namespace header
})

test("other formats: a label counts, a mention of the marker does not", async () => {
  const m = URI + "trainedAlgorithmicMedia"
  const verdict = async (s) => (await detect(new Uint8Array(A(s)))).verdict
  for (const head of ["RIFF....WEBP", "RIFF....WAVE", "ID3.........", "....ftypisom", "....ftypM4A "]) {
    assert.equal(await verdict(head + xmpAttr(m)), "ai", head)
    assert.equal(await verdict(head + manifest(m)), "ai", head)
    assert.equal(await verdict(`${head}comment=this is not ${m}`), "unknown", head)
    assert.equal(await verdict(`${head}${manifest(URI + "digitalCapture")} title: not ${m}`), "unknown", head)
  }
  // a PNG with a damaged signature is searched like these
  assert.equal(await verdict("\x89PNG\n\x1a\n....." + `tEXt not ${m}`), "unknown")
})

test("GIF: a manifest label is read wherever the 255-byte blocks cut it", () => {
  for (let pad = 0; pad < 256; pad++) {
    const data = "-".repeat(pad) + manifest(URI + "trainedAlgorithmicMedia")
    const blocks = data.match(/[^]{1,255}/g).map((b) => String.fromCharCode(b.length) + b).join("")
    const [s] = one(new Uint8Array(A("GIF89a....\x21\xff\x0bC2PA_GIF\x01\0\0" + blocks + "\0;")))
    assert.equal(s?.score, 0.98, `pad ${pad}`)
  }
})

test("GIF: a comment naming C2PA_GIF, or an empty manifest, does not hide the real one", () => {
  const data = manifest("trainedAlgorithmicMedia")
  const app = (blocks) => "\x21\xff\x0bC2PA_GIF\x01\0\0" + blocks + "\0"
  for (const before of ["\x21\xfe\x0bC2PA_GIFabc\0", app("")]) {
    const [s] = one(new Uint8Array(A("GIF89a...." + before + app(String.fromCharCode(data.length) + data) + ";")))
    assert.equal(s?.score, 0.98)
  }
})

test("C2PA manifest: a value whose CBOR length byte is 0x80-0x9F is read", () => {
  const value = "a".repeat(140 - 24) + "/trainedAlgorithmicMedia"
  const [s] = one(png(["IHDR", "x"], ["caBX", manifest(value) + "\x64tail"], ["IDAT", "y"]))
  assert.equal(s.score, 0.98)
  assert.equal(s.validated, true)
})
