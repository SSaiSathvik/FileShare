import { duration } from "./time.mjs";
// Exercise both ends of the download protocol with simulated browser events.
import assert from "node:assert/strict";
import { browserDownload } from "./stream.mjs";
import { createHash } from "node:crypto";
assert.equal(duration(59.3), "1m 0s");
assert.equal(duration(3661), "1h 1m 1s");
assert.equal(duration(19), "19s");
const handlers = {};
const scope = "https://example.org/FileShare/receive/";
globalThis.self = {
  registration: { scope },
  addEventListener(type, fn) {
    handlers[type] = fn;
  },
};
await import("./download-worker.js");
globalThis.window = { TransformStream };
navigator.serviceWorker = {
  async register() {
    return {
      scope,
      active: {
        state: "activated",
        postMessage(data, transfer) {
          handlers.message(
            structuredClone({ data, ports: [transfer[0]] }, { transfer }),
          );
        },
      },
    };
  },
};
let response, path;
globalThis.document = {
  createElement() {
    return {};
  },
  body: {
    append(frame) {
      path = frame.src;
      handlers.fetch({
        request: { url: path },
        respondWith(r) {
          response = r;
        },
      });
    },
  },
};
const chunk = crypto.getRandomValues(new Uint8Array(49152));
const count = 3000,
  size = chunk.length * count;
const writer = await browserDownload(
  { name: "test + new.bin", size },
  assert.fail,
);
assert.equal(response.headers.get("content-length"), String(size));
assert.match(
  response.headers.get("content-disposition"),
  /test%20%2B%20new.bin/,
);
handlers.fetch({
  request: { url: path },
  respondWith(r) {
    assert.equal(r.status, 410);
  },
});
const expected = createHash("sha256"),
  actual = createHash("sha256");
let n = 0;
const drain = response.body.pipeTo(
  new WritableStream({
    write(x) {
      n += x.length;
      actual.update(x);
    },
  }),
);
for (let i = 0; i < count; i++) {
  expected.update(chunk);
  await writer.write(chunk);
}
assert.ok(n < size);
await writer.close();
await drain;
assert.equal(n, size);
assert.equal(actual.digest("hex"), expected.digest("hex"));
console.log(
  "Verified worker stream",
  n,
  "bytes, final chunk withheld until close and repeat URL rejected",
);
process.exit(0);
