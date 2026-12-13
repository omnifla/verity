import { defineConfig } from "tsup"

export default defineConfig({
  entry: {
    index: "src/index.ts",
    text: "src/text/index.ts",
    image: "src/image/index.ts",
    audio: "src/audio/index.ts",
    video: "src/video/index.ts"
  },
  format: ["esm", "cjs"],
  dts: true,
  clean: true,
  splitting: true,
  cjsInterop: true,
  target: "node18"
})
