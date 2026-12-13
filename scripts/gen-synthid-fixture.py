import json
import numpy as np

KEYS = [654, 400, 836, 123, 340, 443, 597, 160, 57, 29, 590, 639, 13, 715, 468, 990, 966, 226, 324, 585,
        118, 504, 421, 521, 129, 669, 732, 225, 90, 960]
N = 5
SIZE = 65536
SEED = 0
HIST = 1024
MULT = 6364136223846793005
VOCAB = 5000
DEPTH = len(KEYS)

np.seterr(over="ignore")
raw = np.random.RandomState(SEED).randint(0, 2**32, size=SIZE, dtype=np.uint32)
assert int(raw[0]) == 2357136044 and int(raw[1]) == 2546248239
TABLE = (raw & 1).astype(np.int64)
KEYS_NP = np.array(KEYS, dtype=np.int64)


def wrap(x):
    return ((x + 2**63) % 2**64) - 2**63


def step_py(h, d):
    return wrap((h + d) * MULT + 1)


def step_np(h, d):
    return (h + d) * np.int64(MULT) + np.int64(1)


def g_values(tokens):
    rows = []
    for i in range(len(tokens) - N + 1):
        h = 1
        for t in tokens[i:i + N]:
            h = step_py(h, t)
        rows.append("".join(str(int(TABLE[step_py(h, k) % SIZE])) for k in KEYS))
    return rows


def keep_mask(tokens):
    window = [0] * HIST
    keep = []
    for i in range(len(tokens) - N + 1):
        h = 1
        for t in tokens[i:i + N - 1]:
            h = step_py(h, t)
        keep.append(h not in window)
        window = [h] + window[:-1]
    return keep


def score(tokens, eos=None):
    rows = g_values(tokens)
    keep = keep_mask(tokens)
    eos_at = tokens.index(eos) if eos is not None and eos in tokens else -1
    used = 0
    total = 0
    for i, row in enumerate(rows):
        if not keep[i]:
            continue
        if eos_at >= 0 and i + N - 1 >= eos_at:
            continue
        used += 1
        total += row.count("1")
    count = used * DEPTH
    mean = total / count
    z = (mean - 0.5) * 2 * (count ** 0.5)
    return {"positions": used, "meanG": mean, "z": z}


def generate(rng, length):
    seq = [int(x) for x in rng.randint(0, VOCAB, size=8)]
    out = []
    context = [0] * (N - 1)
    for t in range(length):
        if t > 0:
            context = seq[-(N - 1):]
        logits = rng.normal(size=VOCAB)
        probs = np.exp(logits - logits.max())
        probs /= probs.sum()
        h = np.int64(1)
        for c in context:
            h = step_np(h, np.int64(c))
        cand = step_np(h, np.arange(VOCAB, dtype=np.int64))
        hk = step_np(cand[:, None], KEYS_NP[None, :])
        g = TABLE[hk % SIZE]
        for d in range(DEPTH):
            gd = g[:, d]
            mass = (gd * probs).sum()
            probs = probs * (1 + gd - mass)
        probs /= probs.sum()
        tok = int(rng.choice(VOCAB, p=probs))
        out.append(tok)
        seq.append(tok)
    return out


rng = np.random.RandomState(1234)
watermarked = generate(rng, 300)
plain = [int(x) for x in rng.randint(0, VOCAB, size=300)]
base = [int(x) for x in rng.randint(0, VOCAB, size=40)]
repeated = base * 3
with_eos = [int(x) for x in rng.randint(10, VOCAB, size=100)]
with_eos[60] = 7

cases = [
    {"name": "watermarked", "tokens": watermarked, "eos": None},
    {"name": "plain", "tokens": plain, "eos": None},
    {"name": "repeated", "tokens": repeated, "eos": None},
    {"name": "eos", "tokens": with_eos, "eos": 7},
]
for c in cases:
    c["g"] = g_values(c["tokens"])
    c["expected"] = score(c["tokens"], c["eos"])

with open("test/fixtures/synthid.json", "w") as f:
    json.dump({"cases": cases}, f)

for c in cases:
    print(c["name"], c["expected"])