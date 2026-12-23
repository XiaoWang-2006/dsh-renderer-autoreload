# Security & safety

DSH Renderer AutoReload is a **local native patch** for a specific DeepSeek Harness Desktop build. It is not an official DeepSeek project, and it cannot make an unstable GPU, driver, memory module, or operating system stable.

## What the tool changes

- `node apply.mjs install` modifies the installed application archive (`resources/app.asar`) through a supported-source hash whitelist. It refuses unknown builds and unmanaged patches.
- Before writing, the exact original `lib/main.js` is copied to `%USERPROFILE%\.dsh\renderer-autoreload\main.original.js` and verified with SHA-256.
- The replacement redirects only `lib/main.js` to the patched payload appended to the archive. The archive is read back after the write; installation records are stored in the same local state directory.
- `node apply.mjs rollback` restores the original page entry only when the archive hash, backup hash, and installation record all match.
- The injected Electron main-process guard listens for `render-process-gone`, reloads only the affected `webContents` after bounded backoff, records local events, and stops after six reloads in a 60-second window.

## What it does not do

- No model calls, analytics, telemetry, or remote uploads.
- No synthetic keyboard or mouse input, no hidden automation, and no full Harness restart.
- No changes to conversations, credentials, API keys, or the DSH data directory beyond the dedicated `renderer-autoreload` state folder.
- No attempt to repair hardware, graphics drivers, or the cause of a crash. If other applications crash, WHEA errors appear, or the machine blue-screens, troubleshoot system stability first.

## Before installing

1. Read the [compatibility matrix](README.md#兼容性). This release accepts only the verified Windows DSH Desktop `0.3.0-rc.5` `lib/main.js` hash.
2. Save your work and fully quit DeepSeek Harness. Do not edit `app.asar` while another installation or rollback is running.
3. Keep `%USERPROFILE%\.dsh\renderer-autoreload\main.original.js` and `installation.json` until you have rolled back and confirmed that DSH starts normally.
4. Running `node apply.mjs status` and `node apply.mjs doctor` is read-only. Run `doctor` first on a new installation.

## After a DSH upgrade or reinstall

The installer will refuse to patch an unknown `lib/main.js`. That is intentional. Wait for a tested compatibility update; do not copy an old patched archive over a new DSH version.

## Reporting a vulnerability

Please use the repository's **Security → Report a vulnerability** form rather than a public issue for archive-corruption, rollback-bypass, or privilege-impacting problems. Include the DSH version, Windows version, command run, and a redacted error message. Never attach API keys, credentials, conversations, or an unredacted `app.asar`.
