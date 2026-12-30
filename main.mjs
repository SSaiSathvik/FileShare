import Peer from "peerjs";
import QRCode from "qrcode";
import { random, derive, channel, transmit, sink } from "./transfer.mjs";
import { browserDownload } from "./stream.mjs";
let streamed = false,
  pendingSave = false,
  guarded = false;
function leave(event) {
  event.preventDefault();
  event.returnValue = true;
}
function shortcut(event) {
  if (
    event.key === "F5" ||
    ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "r")
  ) {
    event.preventDefault();
    label(
      "warn",
      "Reload blocked. Keep this tab open until the transfer and download finish.",
    );
  }
}
function guard(active) {
  guarded = active;
  if (active) {
    window.addEventListener("beforeunload", leave);
    window.addEventListener("keydown", shortcut);
  } else {
    window.removeEventListener("beforeunload", leave);
    window.removeEventListener("keydown", shortcut);
    label("warn", "");
  }
}

import { duration } from "./time.mjs";
const $ = (id) => document.getElementById(id);
const show = (id, on = true) => ($(id).hidden = !on);
const label = (id, s) => ($(id).textContent = s);
const fmt = (n) =>
  n >= 1073741824
    ? (n / 1073741824).toFixed(2) + " GiB"
    : n >= 1048576
      ? (n / 1048576).toFixed(2) + " MiB"
      : n >= 1024
        ? (n / 1024).toFixed(1) + " KiB"
        : n + " B";
const base = location.origin + location.pathname;
const delay = (t) => new Promise((r) => setTimeout(r, t));
let digest;
let sender = true,
  selection = [],
  peer,
  connection,
  write,
  key,
  timer,
  ended = false,
  authenticated = false,
  stage = "setup";
let index = 0,
  count,
  file,
  accept,
  writer,
  parts,
  paused = false,
  ack = 0,
  started;
function mode(send) {
  sender = send;
  show("pick", send);
  show("join", !send);
  $("send").classList.toggle("active", send);
  $("receive").classList.toggle("active", !send);
  label("start", send ? "Create sharing link →" : "Connect to sender →");
  $("password").placeholder = send
    ? "Password (optional)"
    : "Password if required";
  label("warn", "");
}
$("send").onclick = () => mode(true);
$("receive").onclick = () => mode(false);
if (location.hash) {
  $("url").value = location.href;
  history.replaceState(null, "", base);
  mode(false);
}
function list() {
  $("list").replaceChildren();
  selection.forEach((f, i) => {
    const row = document.createElement("div"),
      name = document.createElement("span"),
      remove = document.createElement("button");
    row.className = "row";
    name.textContent = (f.webkitRelativePath || f.name) + " · " + fmt(f.size);
    remove.textContent = "×";
    remove.ariaLabel = "Remove " + f.name;
    remove.onclick = () => {
      selection.splice(i, 1);
      list();
    };
    row.append(name, remove);
    $("list").append(row);
  });
  label(
    "total",
    selection.length
      ? selection.length +
          " selected · " +
          fmt(selection.reduce((a, f) => a + f.size, 0))
      : "",
  );
  label("warn", "");
}
for (const [btn, input] of [
  ["drop", "files"],
  ["folder", "folders"],
]) {
  $(btn).onclick = () => $(input).click();
  $(input).onchange = (e) => {
    selection.push(...e.target.files);
    e.target.value = "";
    list();
  };
}
$("drop").ondragover = (e) => e.preventDefault();
$("drop").ondrop = (e) => {
  e.preventDefault();
  selection.push(...e.dataTransfer.files);
  list();
};
$("reset").onclick = () => {
  if (
    guarded &&
    !window.confirm(
      ended
        ? "Have all downloads finished? Leaving now can discard unsaved files."
        : "Stop this transfer? Both devices will need a new link.",
    )
  )
    return;
  guard(false);
  ended = true;
  peer?.destroy();
  location.reload();
};
$("copy").onclick = async () => {
  try {
    await navigator.clipboard.writeText($("link").value);
    label("copy", "Link copied ✓");
  } catch {
    $("link").select();
    label("copy", "Select and copy the link above");
  }
};
function screen(title, note = "", action, fn) {
  label("title", title);
  label("note", note);
  for (const id of ["action", "meter", "invite"]) show(id, false);
  if (action) {
    show("action");
    label("action", action);
    $("action").onclick = () => Promise.resolve().then(fn).catch(fail);
  }
}
function fail(err) {
  if (ended) return;
  ended = true;
  guard(pendingSave);
  clearTimeout(timer);
  writer?.abort().catch(() => {});
  peer?.destroy();
  screen(
    "Transfer stopped",
    err?.message === "Download unavailable"
      ? "The browser could not finish the download. Allow downloads and check free space, or open a fresh link in desktop Edge or Chrome."
      : err?.name === "OperationError"
        ? "Check the password and ask for a fresh link."
        : err?.message === "Integrity check failed"
          ? "Size or SHA-256 mismatch. Discard the failed file and send again."
          : "Check the link, free space and network. Keep both pages open and try a fresh link. Some networks block direct transfers.",
  );
  label("reset", "Start over");
}
function record(hash) {
  const details = document.createElement("details"),
    title = document.createElement("summary");
  title.textContent = file.name + " · Verified ✓";
  details.style.overflowWrap = "anywhere";
  details.append(title, "SHA-256 · " + hash);
  $("checks").append(details);
}
function finish() {
  ended = true;
  guard(pendingSave);
  clearTimeout(timer);
  screen(
    "Verified ✓",
    (streamed
      ? "Check Downloads for completion before closing this tab. "
      : "") +
      count +
      " file" +
      (count === 1 ? "" : "s") +
      " matched the original size and SHA-256. " +
      ($("downloads").childElementCount
        ? "Save each download below before leaving."
        : ""),
  );
  label("reset", "New transfer");
}
let sampleBytes = 0,
  speed = 0;
function progress(n) {
  const now = performance.now();
  const seconds = (now - started) / 1000;
  if (!paused && seconds >= 0.5 && n > sampleBytes) {
    const current = (n - sampleBytes) / seconds;
    const weight = 1 - Math.exp(-seconds / 4);
    speed = speed ? speed + (current - speed) * weight : current;
    started = now;
    sampleBytes = n;
  }
  $("bar").value = file.size ? n / file.size : 1;
  label(
    "rate",
    fmt(n) +
      " / " +
      fmt(file.size) +
      " · " +
      (paused
        ? "Paused"
        : speed
          ? fmt(speed) + "/s · " + duration((file.size - n) / speed) + " left"
          : "Estimating…"),
  );
}
function begin() {
  started = performance.now();
  paused = false;
  ack = 0;
  sampleBytes = 0;
  speed = 0;
  stage = "active";
  screen(
    (sender ? "Sending " : "Receiving ") + (index + 1) + " of " + count,
    file.name,
    sender ? "Pause" : null,
    () => {
      paused = !paused;
      if (!paused) {
        started = performance.now();
        sampleBytes = ack;
        speed = 0;
      }
      label("action", paused ? "Resume" : "Pause");
      progress(ack);
    },
  );
  show("meter");
  progress(0);
}
async function offer() {
  file = selection[index];
  stage = "offered";
  screen(
    "Waiting for acceptance",
    file.name + " · " + fmt(file.size) + " · " + (index + 1) + " of " + count,
  );
  await write({
    offer: file.webkitRelativePath || file.name,
    size: file.size,
    count,
  });
}
async function save() {
  $("action").disabled = true;
  try {
    parts = [];
    writer = null;
    if (window.showSaveFilePicker) {
      const handle = await window.showSaveFilePicker({
        suggestedName: file.name,
      });
      writer = await handle.createWritable();
    } else if (file.size > 134217728) {
      label(
        "note",
        "Preparing a browser download… Allow the download if prompted.",
      );
      try {
        writer = await browserDownload(file, fail);
        streamed = true;
      } catch {
        if (!ended) {
          await write({ blocked: true });
          screen(
            "Download unavailable",
            "Allow downloads and retry here, or ask for a new link in desktop Edge or Chrome.",
            "Retry download",
            save,
          );
        }
        return;
      }
    }
    if (ended) {
      await writer?.abort();
      return;
    }
    accept = await sink(
      file.size,
      async (bytes) => {
        if (writer) {
          try {
            await writer.write(bytes);
          } catch {
            throw Error("Download unavailable");
          }
        } else parts.push(bytes);
      },
      async () => {
        if (writer) {
          try {
            await writer.close();
          } catch {
            throw Error("Download unavailable");
          }
          writer = null;
        } else {
          const a = document.createElement("a");
          a.href = URL.createObjectURL(new Blob(parts));
          a.download = file.name;
          a.textContent = "Download " + file.name + " ✓";
          $("downloads").append(a);
          parts = [];
        }
      },
    );
    begin();
    await write({ ready: true });
  } catch (e) {
    if (e.name !== "AbortError") throw e;
  } finally {
    $("action").disabled = false;
  }
}
async function handle(m) {
  if (ended) return;
  if (stage === "hello" && sender && m.hello) {
    authenticated = true;
    clearTimeout(timer);
    count = selection.length;
    return offer();
  }
  if (sender) {
    if (stage === "offered" && m.blocked) {
      screen(
        "Waiting for receiver",
        "Their browser could not start the download. They can retry, or you can start over and send a new link for desktop Edge or Chrome.",
      );
      return;
    }
    if (stage === "offered" && m.ready) {
      begin();
      digest = null;
      transmit(
        file,
        (m) => {
          if (m.end) {
            digest = m.end;
            $("bar").value = 1;
            label("rate", "Waiting for receiver verification…");
          }
          return write(m);
        },
        async (pos) => {
          while (
            !ended &&
            (paused ||
              pos - ack > 8388608 ||
              connection.dataChannel.bufferedAmount > 2097152)
          )
            await delay(paused ? 100 : 4);
          if (ended) throw Error("Stopped");
        },
      ).catch(fail);
      return;
    }
    if (stage === "active" && Number.isSafeInteger(m.ack)) {
      ack = m.ack;
      if (!digest) progress(ack);
      return;
    }
    if (stage === "active" && digest && m.verified === digest) {
      record(digest);
      if (++index < count) return offer();
      finish();
      return;
    }
  } else {
    if (
      stage === "hello" &&
      typeof m.offer === "string" &&
      Number.isSafeInteger(m.size) &&
      m.size >= 0 &&
      Number.isSafeInteger(m.count) &&
      m.count > index
    ) {
      authenticated = true;
      clearTimeout(timer);
      count = m.count;
      stage = "offered";
      file = {
        name:
          m.offer
            .split(/[\\/]/)
            .pop()
            .replace(/[\u0000-\u001f<>:"|?*\u202a-\u202e]/g, "_") || "download",
        size: m.size,
      };
      const useStream = !window.showSaveFilePicker && file.size > 134217728;
      screen(
        "File " + (index + 1) + " of " + count,
        m.offer +
          " · " +
          fmt(file.size) +
          (useStream
            ? " · Allow the browser download and keep this tab open until it finishes."
            : ""),
        useStream ? "Accept & download" : "Accept & save",
        save,
      );
      return;
    }
    if (stage === "active") {
      const result = await accept(m);
      if (typeof result === "number") {
        if (result === file.size) {
          $("bar").value = 1;
          label("rate", "Checking SHA-256 and finishing download…");
        }
        if (result !== file.size && result - ack >= 524288) {
          ack = result;
          progress(ack);
          await write({ ack });
        }
      } else {
        pendingSave = streamed || $("downloads").childElementCount > 0;
        record(result);
        stage = "hello";
        await write({ verified: result });
        if (++index === count) finish();
        else screen("File verified", "Waiting for the next file…");
      }
      return;
    }
  }
  throw Error("Unexpected message");
}
function bind(c) {
  if (connection || ended) {
    c.close();
    return;
  }
  connection = c;
  c.on("error", fail);
  c.on("close", fail);
  c.on("open", () => {
    stage = "hello";
    clearTimeout(timer);
    timer = setTimeout(fail, 30000);
    screen("Checking link…");
    write = channel(c.dataChannel, key, sender, handle, fail);
    if (!sender) write({ hello: true }).catch(fail);
  });
}
$("start").onclick = async () => {
  try {
    if (sender && !selection.length)
      return label("warn", "Choose at least one file.");
    let id = random(16),
      secret = random(32);
    if (!sender) {
      const link = $("url").value.trim();
      const match = link.match(/#([a-f0-9]{32})\.([a-f0-9]{64})$/);
      if (!match || link.split("#")[0] !== base)
        return label("warn", "Paste the complete link from the sender.");
      id = match[1];
      secret = match[2];
    }
    guard(true);
    show("setup", false);
    show("session");
    label("warn", "");
    screen("Connecting…");
    key = await derive(secret, $("password").value);
    $("password").value = "";
    timer = setTimeout(fail, 40000);
    peer = new Peer(sender ? id : random(16), {
      secure: true,
      config: { iceServers: [{ urls: "stun:stun.l.google.com:19302" }] },
    });
    peer.on("disconnected", () => {
      if (!authenticated && !connection) fail();
    });
    peer.on("error", (e) => {
      if (!authenticated) fail(e);
    });
    peer.on("connection", (c) => (sender ? bind(c) : c.close()));
    peer.on("open", async () => {
      if (!sender) {
        bind(peer.connect(id, { serialization: "raw", reliable: true }));
        return;
      }
      clearTimeout(timer);
      screen(
        "Ready to share",
        "Send this private link to one person or let them scan the code. Keep this tab open.",
      );
      show("invite");
      $("link").value = base + "#" + id + "." + secret;
      await QRCode.toCanvas($("qr"), $("link").value, {
        width: 206,
        margin: 4,
      });
    });
  } catch (e) {
    fail(e);
  }
};
