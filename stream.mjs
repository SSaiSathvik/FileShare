// Hold back one chunk until the size and digest have both passed.
export function downloadStream() {
  const { readable, writable } = new TransformStream();
  const out = writable.getWriter();
  let last;
  return {
    readable,
    writer: {
      async write(chunk) {
        if (last) await out.write(last);
        last = chunk;
      },
      async close() {
        if (last) await out.write(last);
        last = null;
        await out.close();
      },
      async abort() {
        last = null;
        await out.abort();
      },
    },
  };
}
export async function browserDownload(file, onError) {
  const unavailable = () => new Error("Download unavailable");
  if (!navigator.serviceWorker || !window.TransformStream) throw unavailable();
  const reg = await navigator.serviceWorker.register("./download-worker.js", {
    scope: "./receive/",
  });
  const worker = reg.active || reg.installing || reg.waiting;
  if (!worker) throw unavailable();
  if (worker.state !== "activated")
    await new Promise((resolve, reject) => {
      const timeout = setTimeout(() => reject(unavailable()), 15000);
      worker.addEventListener("statechange", () => {
        if (worker.state === "activated") {
          clearTimeout(timeout);
          resolve();
        }
      });
    });
  const { readable, writer } = downloadStream();
  const path = new URL(crypto.randomUUID(), reg.scope).href;
  const { port1, port2 } = new MessageChannel();
  const iframe = document.createElement("iframe");
  iframe.hidden = true;
  let timeout;
  const started = new Promise((resolve, reject) => {
    timeout = setTimeout(() => reject(unavailable()), 25000);
    port1.onmessage = ({ data }) => {
      if (data === "ready") {
        iframe.src = path;
        document.body.append(iframe);
      } else if (data === "started") {
        clearTimeout(timeout);
        resolve();
      } else if (data === "cancel") {
        clearTimeout(timeout);
        reject(unavailable());
        onError(unavailable());
      }
    };
  });
  try {
    worker.postMessage({ path, name: file.name, size: file.size, readable }, [
      port2,
      readable,
    ]);
    await started;
    return writer;
  } catch (e) {
    clearTimeout(timeout);
    port1.close();
    iframe.remove();
    writer.abort().catch(() => {});
    throw unavailable();
  }
}
