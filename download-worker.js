// Scoped only to /receive/. No network fetches or cache storage.
const pending = new Map();
self.addEventListener("message", (event) => {
  const { path, name, size, readable } = event.data;
  const port = event.ports[0];
  if (
    !port ||
    !path.startsWith(self.registration.scope) ||
    !readable ||
    pending.has(path)
  )
    return;
  pending.set(path, { port, name, size, readable });
  setTimeout(() => {
    if (pending.delete(path)) readable.cancel().catch(() => {});
  }, 30000);
  port.postMessage("ready");
});
self.addEventListener("fetch", (event) => {
  const path = event.request.url;
  const entry = pending.get(path);
  if (!entry) {
    event.respondWith(new Response("Download expired", { status: 410 }));
    return;
  }
  pending.delete(path);
  const { port, name, size, readable } = entry;
  const safe = encodeURIComponent(name).replace(
    /['()*]/g,
    (c) => "%" + c.charCodeAt(0).toString(16),
  );
  const reader = readable.getReader();
  const body = new ReadableStream({
    async pull(controller) {
      try {
        const { value, done } = await reader.read();
        if (done) controller.close();
        else controller.enqueue(value);
      } catch (e) {
        controller.error(e);
        port.postMessage("cancel");
      }
    },
    cancel() {
      port.postMessage("cancel");
      return reader.cancel();
    },
  });
  event.respondWith(
    new Response(body, {
      headers: {
        "Content-Type": "application/octet-stream",
        "Content-Disposition": "attachment; filename*=UTF-8''" + safe,
        "Content-Length": String(size),
        "Cache-Control": "no-store",
        "X-Content-Type-Options": "nosniff",
        "Content-Security-Policy": "default-src 'none'",
      },
    }),
  );
  port.postMessage("started");
});
