import type { Signal } from "../types";

export interface SynthIDConfig {
  keys: readonly number[];
  ngramLen: number;
  samplingTableSize: number;
  samplingTableSeed: number;
  contextHistorySize: number;
  eosTokenId?: number;
}

export interface SynthIDScore {
  positions: number;
  meanG: number;
  z: number;
}

export const synthidDemoConfig: SynthIDConfig = {
  keys: [
    654, 400, 836, 123, 340, 443, 597, 160, 57, 29, 590, 639, 13, 715, 468, 990,
    966, 226, 324, 585, 118, 504, 421, 521, 129, 669, 732, 225, 90, 960,
  ],
  ngramLen: 5,
  samplingTableSize: 65536,
  samplingTableSeed: 0,
  contextHistorySize: 1024,
};

const MULT = 6364136223846793005n;
const wrap = (x: bigint) => BigInt.asIntN(64, x);
const step = (h: bigint, d: bigint) => wrap((h + d) * MULT + 1n);

export function mt19937(seed: number): () => number {
  const mt = new Uint32Array(624);
  mt[0] = seed >>> 0;
  for (let i = 1; i < 624; i++) {
    const prev = mt[i - 1]!;
    mt[i] = (Math.imul(1812433253, prev ^ (prev >>> 30)) + i) >>> 0;
  }
  let idx = 624;
  return () => {
    if (idx >= 624) {
      for (let k = 0; k < 624; k++) {
        const y = (mt[k]! & 0x80000000) | (mt[(k + 1) % 624]! & 0x7fffffff);
        mt[k] =
          (mt[(k + 397) % 624]! ^ (y >>> 1) ^ (y & 1 ? 0x9908b0df : 0)) >>> 0;
      }
      idx = 0;
    }
    let y = mt[idx++]!;
    y ^= y >>> 11;
    y ^= (y << 7) & 0x9d2c5680;
    y ^= (y << 15) & 0xefc60000;
    y ^= y >>> 18;
    return y >>> 0;
  };
}

const tables = new Map<string, Uint8Array>();

function samplingTable(size: number, seed: number): Uint8Array {
  const id = `${seed}:${size}`;
  let table = tables.get(id);
  if (!table) {
    const next = mt19937(seed);
    table = new Uint8Array(size);
    for (let i = 0; i < size; i++) table[i] = next() & 1;
    tables.set(id, table);
  }
  return table;
}

export function computeGValues(
  tokens: readonly number[],
  config: SynthIDConfig,
) {
  const n = config.ngramLen;
  const depth = config.keys.length;
  const table = samplingTable(
    config.samplingTableSize,
    config.samplingTableSeed,
  );
  const size = BigInt(config.samplingTableSize);
  const keys = config.keys.map(BigInt);
  const positions = Math.max(0, tokens.length - n + 1);
  const g = new Uint8Array(positions * depth);

  for (let i = 0; i < positions; i++) {
    let h = 1n;
    for (let j = 0; j < n; j++) h = step(h, BigInt(tokens[i + j]!));
    for (let d = 0; d < depth; d++) {
      const slot = ((step(h, keys[d]!) % size) + size) % size;
      g[i * depth + d] = table[Number(slot)]!;
    }
  }
  return { g, positions, depth };
}

function contextRepetitionMask(
  tokens: readonly number[],
  config: SynthIDConfig,
): boolean[] {
  const n = config.ngramLen;
  const positions = Math.max(0, tokens.length - n + 1);
  const counts = new Map<bigint, number>();
  const window: bigint[] = [];
  let head = 0;
  const keep: boolean[] = [];

  for (let i = 0; i < positions; i++) {
    let h = 1n;
    for (let j = 0; j < n - 1; j++) h = step(h, BigInt(tokens[i + j]!));
    keep.push(!counts.has(h));
    window.push(h);
    counts.set(h, (counts.get(h) ?? 0) + 1);
    if (window.length - head > config.contextHistorySize) {
      const old = window[head++]!;
      const left = counts.get(old)! - 1;
      if (left === 0) counts.delete(old);
      else counts.set(old, left);
    }
  }
  return keep;
}

export function scoreSynthid(
  tokens: readonly number[],
  config: SynthIDConfig = synthidDemoConfig,
): SynthIDScore {
  const { g, positions, depth } = computeGValues(tokens, config);
  const keep = contextRepetitionMask(tokens, config);
  const eosAt =
    config.eosTokenId === undefined ? -1 : tokens.indexOf(config.eosTokenId);

  let used = 0;
  let sum = 0;
  for (let i = 0; i < positions; i++) {
    if (!keep[i]) continue;
    if (eosAt >= 0 && i + config.ngramLen - 1 >= eosAt) continue;
    used++;
    for (let d = 0; d < depth; d++) sum += g[i * depth + d]!;
  }

  const count = used * depth;
  if (count === 0) return { positions: used, meanG: 0, z: 0 };
  const meanG = sum / count;
  const z = (meanG - 0.5) * 2 * Math.sqrt(count);
  return { positions: used, meanG, z };
}

const MIN_POSITIONS = 20;
const MIN_Z = 4;

export function detectSynthid(
  tokens: readonly number[],
  config: SynthIDConfig = synthidDemoConfig,
): Signal[] {
  const { positions, meanG, z } = scoreSynthid(tokens, config);
  if (positions < MIN_POSITIONS || z < MIN_Z) return [];
  return [
    {
      detector: "synthid-text",
      kind: "text",
      score: 1 / (1 + Math.exp(-(z - 3))),
      weight: 10,
      validated: true,
      evidence: `SynthID mean g-value ${meanG.toFixed(3)} over ${positions} tokens (z=${z.toFixed(1)})`,
    },
  ];
}
