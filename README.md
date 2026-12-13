<p align="center">
  <img src="https://upload.wikimedia.org/wikipedia/commons/5/55/Verity_normal.svg" alt="verity logo" width="120">
</p>

<h1 align="center">verity</h1>

<p align="center">Check whether text, images, audio or video were made by AI.</p>

## Install

```sh
npm install @omnifla/verity
```

Needs Node 18 or newer. Also works in Bun.

## Use

```ts
import verity from "@omnifla/verity"

const result = await verity.detect(input)

console.log(result.verdict)    // "ai", "human" or "unknown"
console.log(result.confidence) // 0 to 1, how likely it is AI-generated
```

`input` can be:

- a **string**, treated as text
- a **`Uint8Array`**, treated as an image, audio or video file (the type is worked out from the file's first bytes)
- a **`URL`** (`file:`, `http:` or `https:`), which is loaded and then checked

To check a file on disk, use `verity.detectFile("./photo.png")`.

## What you get back

```ts
{
  kind: "text" | "image" | "audio" | "video" | "unknown",
  verdict: "ai" | "human" | "unknown",
  confidence: number, // 0 to 1
  signals: [          // what each detector found
    { detector, kind, score, weight, evidence }
  ]
}
```

The verdict is `"ai"` when `confidence` is 0.5 or higher. It is `"unknown"` (confidence `0`) when nothing useful was found, including files verity doesn't recognise.

## How it works

verity is deliberately simple. It does not run an AI model.

| Type | What it checks | Formats |
| --- | --- | --- |
| Image, audio, video | Looks for AI labels in the file's metadata: the C2PA / IPTC "digital source type" markers that some AI tools add (such as `trainedAlgorithmicMedia`). | PNG, JPEG, GIF, WebP · WAV, FLAC, Ogg, MP3, M4A · MP4/MOV, AVI, MKV/WebM |
| Text | A weak guess from how much sentence length varies. Needs at least 300 characters and 5 sentences, otherwise it says nothing. | Plain strings |
| Text (optional) | A [SynthID-Text](https://github.com/google-deepmind/synthid-text) watermark check. Strong evidence, but you have to opt in (see below). | Plain strings |

What that means in practice:

- If a file carries an AI label, verity will catch it. If the label was never added, or was stripped, verity returns `"unknown"`. It never says `"human"` for media.
- The sentence-length check is a rough hint, not proof. Its score stays between 0.2 and 0.8, and it counts for very little next to a real signal.
- Don't use a result alone to accuse someone of anything.

## Check for a SynthID text watermark

SynthID works on tokens, not raw text, so you pass in the tokenizer of the model you think wrote it:

```ts
const result = await verity.detect(text, {
  synthid: {
    tokenize: (text) => myTokenizer.encode(text), // returns number[]
    // config: { ... }  // optional, defaults to the public demo keys
  },
})
```

If the watermark is found, it adds a `synthid-text` signal that outweighs everything else. If it isn't found, nothing is added.

The default `config` is the open-source demo setup. A watermark made with different keys, or a different tokenizer, will not be detected. Pass your own `SynthIDConfig` to match.

## Use one detector

Each detector can be imported on its own. They return a list of signals, not a full result.

```ts
import { detectText, detectSynthid } from "@omnifla/verity/text"
import { detectImage } from "@omnifla/verity/image"
import { detectAudio } from "@omnifla/verity/audio"
import { detectVideo } from "@omnifla/verity/video"
```

`@omnifla/verity/text` also exports `scoreSynthid` and `synthidDemoConfig` for lower-level use.

## Develop

```sh
npm run build      # bundle to dist/
npm run typecheck
npm test           # builds, then runs the tests in test/
```

## License

MIT. See [LICENSE](LICENSE).
