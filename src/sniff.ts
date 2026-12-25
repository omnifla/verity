import type { Kind } from "./types"

const ascii = (b: Uint8Array, start: number, len: number) =>
  String.fromCharCode(...b.subarray(start, start + len))

export function sniff(b: Uint8Array): Exclude<Kind, "text"> | null {
  if (b.length < 12) return null
  if (b[0] === 0x89 && ascii(b, 1, 3) === "PNG") return "image"
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return "image"
  if (ascii(b, 0, 4) === "GIF8") return "image"
  if (ascii(b, 0, 4) === "RIFF") {
    const form = ascii(b, 8, 4)
    if (form === "WEBP") return "image"
    if (form === "WAVE") return "audio"
    if (form === "AVI ") return "video"
  }
  if (ascii(b, 0, 4) === "fLaC" || ascii(b, 0, 4) === "OggS" || ascii(b, 0, 3) === "ID3") return "audio"
  // MPEG audio sync, except FF FE, which starts UTF-16 text
  if (b[0] === 0xff && b[1] !== 0xfe && ((b[1] ?? 0) & 0xe0) === 0xe0) return "audio"
  if (ascii(b, 4, 4) === "ftyp") {
    const brand = ascii(b, 8, 4)
    if (/^M4[AB]/.test(brand)) return "audio"
    return /^(avif|avis|hei[cmsx]|mif1|crx )$/.test(brand) ? "image" : "video"
  }
  // older QuickTime starts with another atom. Text can hold the same words, so the size before them must be small.
  if (b[0] === 0 && /^(moov|wide|free|skip)$/.test(ascii(b, 4, 4))) return "video"
  // mdat can be any size, so only rule out plain text
  if (ascii(b, 4, 4) === "mdat" && /[^\t\n\r -~]/.test(ascii(b, 0, 12))) return "video"
  if (b[0] === 0x1a && b[1] === 0x45 && b[2] === 0xdf && b[3] === 0xa3) return "video"
  return null
}
