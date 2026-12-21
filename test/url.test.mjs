import test from "node:test"
import assert from "node:assert/strict"
import { createServer } from "node:http"
import verity, { detect } from "../dist/index.js"

let hits = 0
const server = createServer((req, res) => {
  hits++
  if (req.url === "/big") return res.writeHead(200, { "content-length": String(2 ** 31) }).flushHeaders()
  if (req.url === "/empty") return res.writeHead(204).end()
  res.end("x")
})
await new Promise((r) => server.listen(0, "127.0.0.1", r))
const base = `http://127.0.0.1:${server.address().port}`
test.after(() => {
  server.closeAllConnections()
  server.close()
})

test("URL input is rejected unless allowUrls is set, and nothing is requested", async () => {
  for (const url of [base, "file:///etc/passwd", "data:,x"]) {
    await assert.rejects(detect(new URL(url)), /allowUrls/)
  }
  assert.equal(hits, 0)
})

test("allowUrls loads the URL, per call or through verity.new()", async () => {
  assert.equal((await detect(new URL(base), { allowUrls: true })).kind, "unknown")
  assert.equal((await verity.new({ allowUrls: true }).detect(new URL(`${base}/empty`))).kind, "unknown")
  assert.equal(hits, 2)
})

test("an oversized URL download is refused", async () => {
  await assert.rejects(detect(new URL(`${base}/big`), { allowUrls: true }), /larger than/)
})
