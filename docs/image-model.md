# Image classifier (opt-in)

Metadata only catches labelled files. To also judge the pixels:

```sh
npm install onnxruntime-node sharp
```

```ts
const v = verity.new()
v.model = true // downloads a 23.8 MB model on first use, then caches it
const result = await v.detect(imageBytes)
```

With the model on, an unlabelled image can come back as `"human"`. Formats: PNG, JPEG, GIF, WebP, AVIF.

## The default model

[waterspy-sieve-ft1-int8](https://huggingface.co/KabirAcharya/waterspy-sieve-ft1-int8) (MIT), an INT8 build of [Sieve](https://github.com/Phineas1500/sieve-ai-image-detector). A high score means AI.

## Accuracy

We tested it on 424 images from the [OpenFake](https://huggingface.co/datasets/ComplexDataLab/OpenFake) test set: 168 real photos and 256 AI images from 20 generators, including 32 AI images collected from Reddit.

| | Balanced accuracy | AI images caught | Real photos passed |
| --- | --- | --- | --- |
| As downloaded | 92% | 86% | 98% |
| Shrunk and JPEG-compressed like a web upload | 91% | 82% | 99% |

It is weakest on Reddit images (25 of 32 caught). Treat these numbers as a best case: the real photos were only ImageNet and DOCCI, and the model's authors trained on other parts of this dataset. A `"human"` verdict is weak evidence, not proof.

Rerun it yourself with `npm run eval:image` (downloads the images; `--quick` uses about 100).

## Cache

The model is kept in `$VERITY_CACHE`, else the OS cache folder (`%LOCALAPPDATA%\verity`, `~/Library/Caches/verity`, `~/.cache/verity`). Pass `verity.new({ cacheDir })` to change it. Downloads are checked against a SHA-256.

## Your own model

Set `v.model` to an `"owner/repo"` Hugging Face id (or a base URL) that has a `verity.json` next to its `.onnx` file:

```json
{ "size": 384, "resize": 440, "mean": [0.485, 0.456, 0.406], "std": [0.229, 0.224, 0.225],
  "bias": 0.88, "threshold": 0.65, "sha256": "…", "url": "model.onnx" }
```

The model takes one `[1, 3, size, size]` float image and returns one logit, higher meaning AI. `threshold` is the model's own cut-off. You can also pass the same fields as an object, which also needs a `name` and a full `https://` address as its `url`.

Only load models you trust: the `sha256` comes from the same repo, so it only catches corruption.
