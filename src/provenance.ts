import type { Kind, Signal } from "./types"

export const WINDOW = 8 * 1024 * 1024

/** Buffers that hold only the first and last WINDOW of a file, so chunk lengths can't be followed across them. */
export const windowed = new WeakSet<Uint8Array>()

// Most metadata to turn into a string. Real manifests are far smaller, and V8 throws at about 512 MiB.
const MAX_METADATA = WINDOW * 2

const MARKERS: [string, number][] = [
  ["trainedAlgorithmicMedia", 0.98],
  ["compositeWithTrainedAlgorithmicMedia", 0.9]
]

// One char per byte, so string offsets are byte offsets and ASCII markers match as-is.
// Not TextDecoder("latin1"): that is windows-1252 and remaps bytes 0x80-0x9F, which breaks CBOR lengths.
function latin1(b: Uint8Array, start = 0, end = b.length): string {
  let s = ""
  for (let i = start; i < end; i += 0x8000) s += String.fromCharCode(...b.subarray(i, Math.min(i + 0x8000, end)))
  return s
}

function scannable(bytes: Uint8Array): string {
  if (bytes.length <= WINDOW * 2) return latin1(bytes)
  return latin1(bytes, 0, WINDOW) + "\0" + latin1(bytes, bytes.length - WINDOW)
}

interface Found {
  labels: { value: string; where: string }[]
  manifest: boolean
}

// shortcut: regexes over the XMP packet, not an XML parser; fine for the three shapes tools write, upgrade if one is missed.
// Every repeat is bounded by "<", a quote or a fixed start, so hostile input can't make it quadratic. Keep it that way.
const XMP_VALUE =
  /[\w-]:DigitalSourceType\s*=\s*["']([^"']*)["']|<[\w-]+:DigitalSourceType\b[^<>]*?resource\s*=\s*["']([^"']*)["']|<[\w-]+:DigitalSourceType\b[^<>]*>\s*([^<\s][^<]*)<\//g

function fromXmp(xmp: string, out: Found) {
  for (const m of xmp.matchAll(XMP_VALUE)) out.labels.push({ value: m[1] ?? m[2] ?? m[3]?.trim() ?? "", where: "XMP" })
}

// The manifest is CBOR: the text key "digitalSourceType" (0x71 + 17 chars) followed by a text-string value.
// shortcut: reads that one key/value pair instead of decoding the whole CBOR tree.
const CBOR_KEY = "\x71digitalSourceType"

function fromManifest(jumbf: string, out: Found) {
  out.manifest = true
  for (let i = jumbf.indexOf(CBOR_KEY); i !== -1; i = jumbf.indexOf(CBOR_KEY, i + 1)) {
    const p = i + CBOR_KEY.length
    const head = jumbf.charCodeAt(p)
    if (head >> 5 !== 3) continue
    const n = head & 31
    const [len, at] = n < 24 ? [n, p + 1] : n === 24 ? [jumbf.charCodeAt(p + 1), p + 2] : n === 25 ? [(jumbf.charCodeAt(p + 1) << 8) | jumbf.charCodeAt(p + 2), p + 3] : [0, p]
    if (len) out.labels.push({ value: jumbf.slice(at, at + len), where: "C2PA manifest" })
  }
}

function parsePng(b: Uint8Array): Found {
  const out: Found = { labels: [], manifest: false }
  const dv = new DataView(b.buffer, b.byteOffset, b.byteLength)
  for (let p = 8; p + 12 <= b.length; ) {
    const len = dv.getUint32(p)
    const type = latin1(b, p + 4, p + 8)
    const start = p + 8
    const end = start + len
    if (end + 4 > b.length) break // truncated, keep what we have
    if (len > MAX_METADATA) {} // image data, or metadata too big to be real
    else if (type === "caBX") fromManifest(latin1(b, start, end), out)
    else if (type === "iTXt") {
      // keyword NUL, compression flag, method, language NUL, translated keyword NUL, text.
      // shortcut: compressed XMP (flag 1) is skipped; the XMP spec says to store it uncompressed.
      const d = latin1(b, start, end)
      const k = d.indexOf("\0")
      if (d.slice(0, k) === "XML:com.adobe.xmp" && d.charCodeAt(k + 1) === 0) {
        const text = d.indexOf("\0", d.indexOf("\0", k + 3) + 1)
        fromXmp(d.slice(text + 1), out)
      }
    } else if (type === "IEND") break
    p = end + 4
  }
  return out
}

const XMP_NS = "http://ns.adobe.com/xap/1.0/\0"

function parseJpeg(b: Uint8Array): Found {
  const out: Found = { labels: [], manifest: false }
  let jumbf = ""
  for (let p = 2; p + 4 <= b.length; ) {
    if (b[p] !== 0xff) break
    const m = b[p + 1]!
    if (m === 0xff) { p++; continue } // fill byte
    if (m === 0xda || m === 0xd9) break // metadata sits before the scan data
    if (m === 0x01 || (m >= 0xd0 && m <= 0xd8)) { p += 2; continue } // markers without a length
    const len = (b[p + 2]! << 8) | b[p + 3]!
    const start = p + 4
    const end = p + 2 + len
    if (len < 2 || end > b.length) break
    if (m === 0xe1) {
      const d = latin1(b, start, end)
      if (d.startsWith(XMP_NS)) fromXmp(d.slice(XMP_NS.length), out)
    } else if (m === 0xeb && jumbf.length < MAX_METADATA && b[start] === 0x4a && b[start + 1] === 0x50) {
      // JPEG XT box: "JP", instance, sequence, then the JUMBF bytes. shortcut: a value split across two segments is missed.
      jumbf += latin1(b, start + 8, end)
    }
    p = end
  }
  if (jumbf.includes("c2pa")) fromManifest(jumbf, out)
  return out
}

const PNG_MAGIC = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]

function parse(bytes: Uint8Array): Found | undefined {
  if (PNG_MAGIC.every((v, i) => bytes[i] === v)) return windowed.has(bytes) ? undefined : parsePng(bytes)
  if (bytes[0] === 0xff && bytes[1] === 0xd8) return parseJpeg(bytes)
}

// GIF cuts the manifest into blocks of up to 255 bytes. Their length bytes land inside labels, so join the blocks first.
function gifManifest(gif: string): string {
  const header = "\x21\xff\x0bC2PA_GIF"
  let out = ""
  for (let p = gif.indexOf(header); p !== -1; p = gif.indexOf(header, p)) {
    p += header.length + 3 // 3-byte authentication code
    for (let n; (n = gif.charCodeAt(p)) > 0; p += n + 1) out += gif.slice(p + 1, p + 1 + n)
  }
  return out
}

// shortcut: other containers are not walked, the same label fields are matched anywhere in the bytes.
function parseRaw(text: string): Found {
  const out: Found = { labels: [], manifest: false }
  fromXmp(text, out)
  const jumbf = text.startsWith("GIF8") ? gifManifest(text) : text
  if (jumbf.includes("c2pa") && jumbf.includes("jumb")) fromManifest(jumbf, out)
  return out
}

const isMarker = (value: string, marker: string) => value === marker || value.endsWith("/" + marker)

export function scanProvenance(kind: Exclude<Kind, "text">, bytes: Uint8Array): Signal[] {
  // A label only counts in XMP DigitalSourceType or a C2PA manifest. A file that just mentions the marker is not AI.
  const found = (kind === "image" ? parse(bytes) : undefined) ?? parseRaw(scannable(bytes))
  for (const [marker, score] of MARKERS) {
    const hit = found.labels.find((l) => isMarker(l.value, marker))
    if (hit) return [{ detector: "provenance", kind, score, weight: 10, evidence: `digital source type "${marker}" in ${hit.where}`, validated: true }]
  }
  return found.manifest ? [{ detector: "provenance", kind, score: 0.5, weight: 0, evidence: "C2PA manifest present, no AI source type assertion found" }] : []
}
