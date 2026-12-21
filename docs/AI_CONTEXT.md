# Atlas — AI Context

## Product definition
Atlas is a local-first Chrome/Brave new-tab extension for pages, collections, links, notes, search, and settings. It has no server or account requirement. Browser-local storage is the fallback mode.

## User-visible system model
- The extension is loaded from the repository's `extension/` directory.
- Each browser can operate from its own extension storage.
- Optional shared storage is provided by a native messaging host, not by browser-to-browser direct storage access.
- The host coordinates two plain files: `~/Atlas/atlas.json` (pages, collections, links) and `~/Atlas/notes.md` (the shared notes document).
- Theme remains browser-local.
- The README is the current source for setup, reconnect, conflict, size-limit, and uninstall behavior. Read it before changing those flows.

## Key constraints and invariants
1. **Local-first:** the extension must remain useful without the native host.
2. **Data preservation:** migrations and import/export must not silently drop existing user content.
3. **Conflict visibility:** initial conflicts are user-resolved; later reconnect conflicts are surfaced when both sides changed. Do not replace this with silent destructive merging.
4. **Known concurrency limit:** simultaneous edits to the same shared file are last-write-wins. Do not describe the system as transactional or conflict-free.
5. **Host protocol:** native messaging has a 1 MB message cap; README documents a practical file-size threshold around 900 KB.
6. **Platform support:** the installer supports macOS/Linux with Python 3; Windows is currently not supported.
7. **Browser security:** inspect `extension/manifest.json` before proposing permissions or CSP changes.

## Repository navigation
Start with:
- `README.md` — canonical user behavior, install/update, shared storage, known limitations.
- `extension/manifest.json` — extension manifest, permissions, CSP, new-tab entry point.
- `native-host/` — native messaging host and installer; inspect implementation and tests before changing host behavior.
- `extension/` — extension UI, state, storage, synchronization, and styling. Confirm actual filenames before relying on this map.

## Validation
- Native host regression check: `python3 native-host/test_host.py`.
- For extension changes, inspect the manifest and exercise both browser-local mode and shared-host mode where feasible.
- Test migration/import/export and conflict/reconnect paths when touched.
- Do not report manual browser checks as automated tests.

## Agent task protocol
Before editing, state the relevant files, data flow, compatibility concerns, and tests. After editing, summarize behavior changes, migration impact, validation evidence, and unresolved risks. Never invent test coverage or assume a browser API behaves identically across Chrome and Brave.

## Implementation map (verified repository paths)

Status labels: **VERIFIED** means the path exists in the inspected branch. Responsibility descriptions are **DOCUMENTED/INFERRED FROM NAME** until confirmed by tracing implementation call sites.

| Area | Entry points / files | Agent guidance |
|---|---|---|
| Extension bootstrap | `extension/index.html`, `extension/manifest.json` | Confirm manifest permissions, CSP, and new-tab wiring before browser API changes. |
| Extension behavior and state | `extension/app.js` | Large application module. Trace state ownership, event handlers, persistence calls, import/export, migrations, and UI actions before editing. |
| Visual effects | `extension/entropy.js` | Inspect independently before changing motion/effects; preserve reduced-motion behavior and avoid coupling effects to data state. |
| Shared-file synchronization | `extension/sync.js` | Trace native messaging, reconnect, conflict, and remote-update paths together with the host. |
| Native host | `native-host/atlas_host.py` | Protocol and filesystem boundary. Preserve message framing, size limits, safe file handling, and host/browser compatibility. |
| Host installation | `native-host/install.py` | Changes affect browser registration and installed host copies; inspect uninstall and multi-browser behavior. |
| Host tests | `native-host/test_host.py` | Use temporary fixtures; never test against real user data. |
| Styling | `extension/style.css` | Keep presentation changes separate from state/sync changes. |

### Main data paths

- **Browser-local mode:** extension UI/state in `extension/app.js` → browser extension storage. Verify actual storage wrapper and keys before changing persistence.
- **Shared mode:** extension UI/state → `extension/sync.js` → native messaging → `native-host/atlas_host.py` → shared JSON/Markdown files. Trace both directions and reconnect/conflict behavior.
- **Install/update:** `native-host/install.py` registers/copies the host; extension manifest and installed browser registration must agree.

### High-risk change map

| Change | Inspect together |
|---|---|
| Data model, migration, import/export | `extension/app.js`, fixtures/tests if present, README migration contract |
| Sync/conflict/reconnect | `extension/sync.js`, `native-host/atlas_host.py`, `native-host/test_host.py`, README |
| Permissions/CSP | `extension/manifest.json`, browser entry points and host registration |
| UI-only behavior | `extension/index.html`, `extension/app.js`, `extension/style.css` |
| Installer/platform behavior | `native-host/install.py`, `native-host/atlas_host.py`, README |

**Not yet documented as a formal contract:** exact storage keys/schema versions, native-message request/response schema, migration version matrix, and sync state machine. Read source before relying on any assumed schema or state transition; add those contracts only after tracing the implementation.
