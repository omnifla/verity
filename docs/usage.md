# Usage

## Input and result

`verity.detect(input)` takes:

- a **string**, treated as text
- a **`Uint8Array`**, treated as an image, audio or video file (the type is sniffed from its first bytes)
- a **`URL`**, only with `allowUrls: true` (see [URL input](#url-input))

`verity.detectFile(path)` reads a file from disk.

```ts
{
  kind: "text" | "image" | "audio" | "video" | "unknown",
  verdict: "ai" | "human" | "unknown",
  confidence: number, // 0 to 1, a score where higher leans AI. Not a calibrated probability
  signals: [{ detector, kind, score, weight, evidence }],
}
```

The verdict is `"ai"` or `"human"` (split at a confidence of 0.5) only when at least one detector that was checked against real data is among the signals: the metadata label, the SynthID watermark and the image classifier. The text heuristic alone never decides, so its result is `"unknown"` with a confidence you can look at. It is also `"unknown"` when nothing was found, including files verity doesn't recognise.

## URL input

`detect()` rejects a `URL` unless you allow it:

```ts
await verity.detect(new URL("https://example.com/photo.png"), { allowUrls: true })
// or for every call: const v = verity.new({ allowUrls: true })
```

Only do this with URLs you trust. An allowed URL can point at your internal network (also through a redirect), and a `file:` URL reads any file your process can. For URLs from your users, fetch the bytes under your own network rules and pass those to `detect()`.

`http:` and `https:` downloads stop after 60 seconds or 256 MiB.

## Metadata labels

Formats: PNG, JPEG, GIF, WebP, AVIF, HEIC, WAV, FLAC, Ogg, MP3, M4A, MP4/MOV, AVI, MKV/WebM.

A label only counts in the XMP `DigitalSourceType` field or the C2PA manifest, so a file that just mentions the words isn't called AI. PNG and JPEG are read field by field. Other formats are searched for those same fields, and only in the first and last 8 MiB if they are over 16 MiB. From files of 2 GiB or more, `detectFile` only reads those two parts, so the image classifier can't judge them. A file whose label was never added, or was stripped, gives `"unknown"`.

## SynthID text watermark

SynthID works on tokens, so pass the tokenizer of the model you think wrote the text:

```ts
await verity.detect(text, {
  synthid: {
    tokenize: (text) => myTokenizer.encode(text), // returns number[]
    // config: { ... }  // optional SynthIDConfig, defaults to the public demo keys of synthid-text 0.2.x
  },
})
```

A found watermark adds a `synthid-text` signal that outweighs everything else. A watermark made with different keys or a different tokenizer won't be found. Neither will one from the Gemini app, which uses another scheme.

We tested it on 2,294 watermarked answers from the [Qwen3-4B SynthID corpus](https://huggingface.co/datasets/xlr8harder/synthid-qwen3-4b-instruct-2507-wildchat), with the right keys. It needs length: it found 84% of answers with 400 or more tokens, 30% of those with 200 to 400, and almost none below that. It was wrong once in 12,982 checks on books, reviews, Wikipedia, unwatermarked answers and answers with other keys.

PyTorch builds the watermark differently on a CPU and on a GPU. verity tries both, but misses text made on GPUs too small to run 65,536 threads at once, such as a T4.

## Use one detector

Each detector can be imported alone. They return signals, not a full result.

```ts
import { detectText, detectSynthid } from "@omnifla/verity/text"
import { detectImage } from "@omnifla/verity/image"
import { detectAudio } from "@omnifla/verity/audio"
import { detectVideo } from "@omnifla/verity/video"
```

## Image classifier

See [image-model.md](image-model.md).
