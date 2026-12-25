// Scores the image model on a random-but-fixed sample of OpenFake's test set, as downloaded and web-degraded.
// Needs `npm run build`, onnxruntime-node and sharp. Needs Node 21+. Usage: node scripts/eval-image.mjs [--quick] [--dir <cache>]
import {
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import sharp from "sharp";
import { detectImageModel } from "../dist/image.js";

const args = process.argv.slice(2);
const quick = args.includes("--quick");
const dir = join(
  args.includes("--dir")
    ? args[args.indexOf("--dir") + 1]
    : join(tmpdir(), "verity-eval"),
  "img",
);
mkdirSync(dir, { recursive: true });

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function retry(fn) {
  for (let i = 0; i < 5; i++) {
    try {
      const v = await fn();
      if (v) return v;
    } catch {}
    await sleep(2000 * (i + 1));
  }
  return null;
}

// [config, rows in split, 100-row pages to sample, max per label per page]. The seed makes the sample repeatable.
const plan = [
  ["core", 91397, quick ? 3 : 14, { real: 12, fake: 16 }],
  ["reddit", 36087, quick ? 1 : 4, { fake: 20 }],
];
let seed = 42;
const rnd = () =>
  (seed = (seed * 1664525 + 1013904223) % 4294967296) / 4294967296;

// Files this run picked. The cache folder can also hold files from runs with other options.
const sample = new Set();

for (const [config, total, pages, caps] of plan) {
  for (let p = 0; p < pages; p++) {
    const offset = Math.floor(rnd() * (total - 100));
    const url = `https://datasets-server.huggingface.co/rows?dataset=ComplexDataLab/OpenFake&config=${config}&split=test&offset=${offset}&length=100`;
    const page = await retry(async () => {
      const res = await fetch(url);
      return res.ok ? res.json() : null;
    });
    if (!page) throw new Error(`could not fetch ${url}`);
    const taken = {};
    const rows = page.rows
      .map((r) => r.row)
      .filter(
        (r) =>
          (config === "core" || r.type === "image") &&
          (taken[r.label] = (taken[r.label] ?? 0) + 1) <= (caps[r.label] ?? 0),
      );
    for (let i = 0; i < rows.length; i += 4) {
      await Promise.all(
        rows.slice(i, i + 4).map(async (r) => {
          // row fields are remote data: no path separators, or they could write outside dir
          const file = join(
            dir,
            `${r.label}__${config === "reddit" ? "reddit" : r.model}__${r.row_id.slice(-8)}.img`.replace(
              /[^\w.-]/g,
              "_",
            ),
          );
          sample.add(file);
          if (existsSync(file)) return;
          const bytes = await retry(async () => {
            const res = await fetch(r.image.src);
            return res.ok ? Buffer.from(await res.arrayBuffer()) : null;
          });
          if (!bytes) return;
          writeFileSync(`${file}.tmp`, bytes); // renamed when complete, so an interrupted run leaves no broken image
          renameSync(`${file}.tmp`, file);
        }),
      );
    }
    console.log(`downloaded ${config} page ${p + 1}/${pages}`);
  }
}

// A score of 0.5 or more means "ai", the same cut-off verity.detect uses.
const rows = [];
for (const file of [...sample].filter((f) => existsSync(f))) {
  const raw = readFileSync(file);
  const [label, gen] = basename(file).split("__");
  const score = async (b) =>
    (await detectImageModel(new Uint8Array(b)))[0].score;
  const web = await sharp(raw)
    .rotate()
    .resize({
      width: 768,
      height: 768,
      fit: "inside",
      withoutEnlargement: true,
    })
    .jpeg({ quality: 60 })
    .toBuffer();
  rows.push({ label, gen, clean: await score(raw), web: await score(web) });
  if (rows.length % 50 === 0) console.log(`scored ${rows.length}`);
}

function metrics(set, key) {
  const fake = set.filter((r) => r.label === "fake");
  const real = set.filter((r) => r.label === "real");
  const caught = fake.filter((r) => r[key] >= 0.5).length;
  const passed = real.filter((r) => r[key] < 0.5).length;
  let wins = 0;
  for (const f of fake)
    for (const r of real)
      wins += f[key] > r[key] ? 1 : f[key] === r[key] ? 0.5 : 0;
  const pct = (n, d) => `${((100 * n) / d).toFixed(1)}% (${n}/${d})`;
  return `AI caught ${pct(caught, fake.length)}, real passed ${pct(passed, real.length)}, balanced ${(50 * (caught / fake.length + passed / real.length)).toFixed(1)}%, AUC ${(wins / (fake.length * real.length)).toFixed(3)}`;
}

console.log(
  `\n${rows.length} images (${rows.filter((r) => r.label === "real").length} real)`,
);
console.log("as downloaded:", metrics(rows, "clean"));
console.log("web-degraded: ", metrics(rows, "web"));
console.log("\nper source, as downloaded:");
const groups = Object.groupBy(rows, (r) => `${r.label} ${r.gen}`);
for (const [name, set] of Object.entries(groups).sort(
  (a, b) => b[1].length - a[1].length,
)) {
  const right = set.filter((r) =>
    r.label === "fake" ? r.clean >= 0.5 : r.clean < 0.5,
  ).length;
  console.log(`  ${name.padEnd(28)} ${right}/${set.length}`);
}
