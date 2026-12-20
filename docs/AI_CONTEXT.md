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
