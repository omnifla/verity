<p align="center">
  <img src="https://upload.wikimedia.org/wikipedia/commons/5/55/Verity_normal.svg" alt="verity logo" width="120">
</p>

<h1 align="center">verity</h1>

<p align="center">Check whether text, images, audio or video were made by AI.</p>

---

## Quick start

```sh
npm install @omnifla/verity
```

```ts
import verity from "@omnifla/verity"

const result = await verity.detectFile("./photo.png")

result.verdict    // "ai", "human" or "unknown"
result.confidence // 0 to 1, higher leans AI
```

Pass a string (text) or a `Uint8Array` (an image, audio or video file) to `verity.detect()` instead. A `URL` works too if you [turn it on](https://github.com/omnifla/verity/blob/main/docs/usage.md#url-input). Needs Node 18 or newer. Also works in Bun.

---

## How it works

verity looks for evidence and combines it. Each detector adds a signal, and `result.signals` shows what each one found.

| Type | What it checks |
| --- | --- |
| Image, audio, video | AI labels in the file's metadata (C2PA / IPTC "digital source type"). Stripped or missing labels give `"unknown"`. |
| Text | A weak hint from sentence-length variation. It never decides the verdict on its own. |
| Image, opt-in | A small ONNX classifier that looks at the pixels. [Details and accuracy](https://github.com/omnifla/verity/blob/main/docs/image-model.md). |
| Text, opt-in | A [SynthID-Text](https://github.com/google-deepmind/synthid-text) watermark check. [Details](https://github.com/omnifla/verity/blob/main/docs/usage.md#synthid-text-watermark). |

`"unknown"` is a normal answer. verity never calls something `"human"` unless a detector that was tested on real data said so, and a result alone isn't proof of anything. More in [docs/usage.md](https://github.com/omnifla/verity/blob/main/docs/usage.md).

---

## License

MIT. See [LICENSE](https://github.com/omnifla/verity/blob/main/LICENSE).

---

## Contributing

Bug reports, fixes and new detectors are welcome. Read [CONTRIBUTING.md](https://github.com/omnifla/verity/blob/main/CONTRIBUTING.md) first.
