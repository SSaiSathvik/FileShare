import { createSHA256 } from "hash-wasm";
const enc = new TextEncoder(),
  dec = new TextDecoder();
export const random = (n) =>
  Array.from(crypto.getRandomValues(new Uint8Array(n)), (x) =>
    x.toString(16).padStart(2, "0"),
  ).join("");
export async function derive(secret, password) {
  const material = await crypto.subtle.importKey(
    "raw",
    enc.encode(secret + password),
    "PBKDF2",
    false,
    ["deriveKey"],
  );
  return crypto.subtle.deriveKey(
    {
      name: "PBKDF2",
      hash: "SHA-256",
      iterations: 600000,
      salt: enc.encode("FileShare-v1" + secret),
    },
    material,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt", "decrypt"],
  );
}
// Separate directions and authenticate message order. One fresh secret per link.
export function channel(dc, key, sender, handle, fail) {
  let out = 0,
    inc = 0,
    queue = Promise.resolve();
  const params = (direction, index) => ({
    name: "AES-GCM",
    additionalData: enc.encode(Number(direction) + "/" + index),
  });
  dc.addEventListener("message", (e) => {
    queue = queue
      .then(async () => {
        const frame = new Uint8Array(e.data);
        const data = new Uint8Array(
          await crypto.subtle.decrypt(
            { ...params(!sender, inc++), iv: frame.slice(0, 12) },
            key,
            frame.slice(12),
          ),
        );
        await handle(
          data[0] === 1
            ? data.subarray(1)
            : JSON.parse(dec.decode(data.subarray(1))),
        );
      })
      .catch(fail);
  });
  return async (message) => {
    const binary = message instanceof Uint8Array;
    const data = binary ? message : enc.encode(JSON.stringify(message));
    const plain = new Uint8Array(data.length + 1);
    plain[0] = Number(binary);
    plain.set(data, 1);
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const cipher = await crypto.subtle.encrypt(
      { ...params(sender, out++), iv },
      key,
      plain,
    );
    const frame = new Uint8Array(cipher.byteLength + 12);
    frame.set(iv);
    frame.set(new Uint8Array(cipher), 12);
    dc.send(frame.buffer);
  };
}
export async function transmit(file, send, ready) {
  const hash = await createSHA256();
  for (let pos = 0; pos < file.size;) {
    await ready(pos);
    const chunk = new Uint8Array(
      await file.slice(pos, pos + 49152).arrayBuffer(),
    );
    if (!chunk.length) throw Error("Cannot read file");
    hash.update(chunk);
    await send(chunk);
    pos += chunk.length;
  }
  await send({ end: hash.digest(), bytes: file.size });
}
export async function sink(size, write, commit) {
  const hash = await createSHA256();
  let n = 0;
  return async (msg) => {
    if (msg instanceof Uint8Array) {
      n += msg.length;
      if (n > size) throw Error("Unexpected size");
      hash.update(msg);
      await write(msg);
      return n;
    }
    if (n !== size || msg.bytes !== size || hash.digest() !== msg.end)
      throw Error("Integrity check failed");
    await commit();
    return msg.end;
  };
}
