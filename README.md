# FileShare

[Open FileShare](https://ssaisathvik.github.io/FileShare/)

Select files or a folder, optionally set a fresh transfer password, then create a link. Share the link privately with one person and send any password separately. The receiver opens the link, connects and accepts each file. Leave both tabs open and devices awake until both show Verified. Expand a verified file to see its SHA-256 checksum.

## Transfer details
 
- File reads are grouped into 1.5 MiB blocks and writes into batches of up to 768 KiB. The remaining time uses a smoothed recent rate and resets after a sender pause.

- Files travel unchanged over an ordered WebRTC data channel in 48 KiB chunks. The receiver checks size and SHA-256 before committing each file and returns its digest. The check covers the incoming bytes. Keep originals until you've checked the saved copies.
- Desktop Chrome or Edge is recommended for direct disk writes. Without a file picker, files up to 128 MiB use an in-memory download link. Larger files stream through a service worker scoped to the receive path. The last chunk is released only after verification. Allow downloads and confirm completion in the browser download manager before leaving. Browsers that disable service workers or transferable streams may require switching to desktop Edge or Chrome. Multiple files are sent sequentially. Folder structure and filesystem metadata are not restored.
- The page requests a confirmation before leaving a live session and blocks common reload shortcuts when the browser allows it. Forced reloads and browser shutdown can still interrupt a transfer. Pause works during a live connection. After disconnection, start again with a fresh link. No cloud copy, TURN relay or offline delivery. Firewalls and restrictive networks may prevent direct connections.
- PeerJS Cloud handles signaling and Google STUN assists with connectivity. They can see network metadata. Peers may learn each other's IP addresses. GitHub Pages serves the static app.
- The URL fragment contains a random session identifier and a 256-bit secret. Anyone with the link and optional password can receive the files. Never post a link publicly. Treat chat history, clipboard and QR codes as sensitive. Use only with trusted people and devices.
- AES-GCM protects messages using a key derived locally from the link secret and optional password. This personal project has not undergone a security audit.

## Development

Use Node 24 and run `npm install` and `npm run build` after editing the modules. Serve over HTTPS or localhost. The generated app.js is included for GitHub Pages.

Run `npm test` with at least 2.2 GB free in a clean working directory. The local WebRTC test passes a synthetic file over 2 GiB through a transferred stream and writes it to loop.bin, rereads it for an independent SHA-256 comparison and checks that altered and truncated input fail verification. It does not exercise public signaling or cross-network connectivity.
