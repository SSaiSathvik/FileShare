import * as rtc from "werift";
import { random, derive, channel, transmit, sink } from "./transfer.mjs";
import fs from "node:fs/promises";
import { createHash } from "node:crypto";
import assert from "node:assert/strict";
const a = new rtc.RTCPeerConnection({
    iceServers: [],
    iceAdditionalHostAddresses: ["127.0.0.1"],
  }),
  b = new rtc.RTCPeerConnection({
    iceServers: [],
    iceAdditionalHostAddresses: ["127.0.0.1"],
  });
const fail = (e) => {
  console.error(e);
  process.exit(1);
};
const key = await derive(random(32), "test-password");
const size = 2147483648 + 1759;
let block = crypto.getRandomValues(new Uint8Array(49152)),
  expected = createHash("sha256");
block = new Uint8Array(Buffer.concat(Array(32).fill(Buffer.from(block))));
let start;
const file = {
  size,
  slice(i, j) {
    const bytes = block.slice(0, Math.min(j, size) - i);
    expected.update(bytes);
    return { arrayBuffer: () => bytes.buffer };
  },
};
let f = await fs.open("loop.bin", "wx");
setInterval(
  () =>
    console.log(
      a.connectionState,
      b.connectionState,
      dc.readyState,
      dc.bufferedAmount,
      ack,
    ),
  3000,
);
// Exercise the no-picker streaming path with a transferred stream.
const { downloadStream } = await import("./stream.mjs");
const { writer, readable } = downloadStream();
const remote = structuredClone(readable, { transfer: [readable] });
const drained = remote.pipeTo(
  new WritableStream({
    write(bytes) {
      return f.writeFile(bytes);
    },
    close() {
      return f.close();
    },
  }),
);
let receive = await sink(
  size,
  (x) => writer.write(x),
  async () => {
    await writer.close();
    await drained;
  },
);
b.ondatachannel = ({ channel: dc }) => {
  dc.binaryType = "arraybuffer";
  dc.addEventListener = (t, h) => (dc.onmessage = h);
  const raw = dc.send.bind(dc);
  dc.send = (x) => raw(Buffer.from(x));
  let count = 0;
  let reply = channel(
    dc,
    key,
    false,
    async (m) => {
      const n = await receive(m);
      if (typeof n === "string") await reply({ verified: n });
      else if (++count % 16 === 0) await reply({ ack: n });
    },
    fail,
  );
};
let dc = a.createDataChannel("test"),
  ack = 0;
dc.binaryType = "arraybuffer";
dc.addEventListener = (t, h) => (dc.onmessage = h);
const raw = dc.send.bind(dc);
dc.send = (x) => raw(Buffer.from(x));
let send = channel(
  dc,
  key,
  true,
  async (m) => {
    if (m.ack) {
      ack = m.ack;
      return;
    }
    console.log("Seconds", (performance.now() - start) / 1000);
    const actual = createHash("sha256");
    for await (const x of (await fs.open("loop.bin")).createReadStream())
      actual.update(x);
    assert.equal(actual.digest("hex"), m.verified);
    assert.equal(expected.digest("hex"), m.verified);
    console.log("Verified", size, m.verified);
    for (const bad of [new Uint8Array([1]), new Uint8Array(0)]) {
      let check = await sink(
        1,
        () => {},
        () => assert.fail(),
      );
      await check(bad);
      await assert.rejects(
        check({
          bytes: 1,
          end: createHash("sha256")
            .update(new Uint8Array([2]))
            .digest("hex"),
        }),
        /Integrity/,
      );
    }
    await fs.unlink("loop.bin");
    console.log("corruption and truncation rejected");
    process.exit(0);
  },
  fail,
);
dc.onopen = () => {
  start = performance.now();
  transmit(file, send, async (pos) => {
    while (pos - ack > 4194304 || dc.bufferedAmount > 2097152)
      await new Promise((r) => setTimeout(r, 4));
  }).catch(fail);
};
await a.setLocalDescription(await a.createOffer());
await b.setRemoteDescription(a.localDescription);
await b.setLocalDescription(await b.createAnswer());
await a.setRemoteDescription(b.localDescription);
