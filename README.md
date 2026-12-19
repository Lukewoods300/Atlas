# Atlas

**A local-first new-tab page for organizing your links — pages, collections, notes, and search, with no server and no account.**

<!-- Screenshot: save as docs/screenshot.png, then uncomment the next line -->
<!-- ![Atlas new-tab page](docs/screenshot.png) -->

Empty by default. Pages live in the sidebar; each page contains collections, and each collection opens its own view with a back button to the page it belongs to (or Home). Home supports loose links and collections. Add links inside a collection, or move existing links with Edit.

The header searches links, collections, pages, and notes. Notes are one file for the whole app: click the notes icon to show or hide the window, and the same text stays on screen as you move between pages and collections. Notes save automatically. Drag the divider to resize the notes window, or focus it and use the arrow keys. Reduced-motion preferences disable the header animation.

Settings contains light/dark themes, shared-storage status, and JSON export/import. Existing v0.2 links migrate automatically; named groups become Home collections. Notes from earlier versions (one per page) are merged into the single notes file under `# <page name>` headings; nothing is dropped. The notes window position and size stay per browser.

## Share data between Chrome and Brave

A browser extension cannot read another browser's storage, so Atlas uses a small native messaging host that keeps two plain files:

| File | Contents |
| --- | --- |
| `~/Atlas/atlas.json` | pages, collections, links |
| `~/Atlas/notes.md` | the one notes file (plain text, editable in any editor) |

Every browser with the extension pointed at these files reads and writes the same copy. Changes show up in the other browser within about a second, and an external edit to either file is picked up too. Theme stays per browser. Without the host installed, Atlas keeps working from the browser's own storage exactly as before.

Setup (macOS or Linux, Python 3 only, no packages):

1. Load the extension in each browser (see Install) and copy its ID from `chrome://extensions` / `brave://extensions` (Developer mode on). Loading the same folder normally gives the same ID in both. If the host is not installed yet, Settings shows the exact command for the browser you are in.
2. Run `python3 native-host/install.py --id <EXTENSION_ID>` (add another `--id` if the two browsers differ). It registers the host for every installed browser it finds (Chrome, Brave, Chromium, Edge) and copies it to `~/Atlas/host/`, so moving this repo later does not break it.
3. Reload the extension in each browser and open a new tab. The status bar reads `STORE FILE / SYNC` and Settings lists the file paths when it is live.

Behavior worth knowing:

- **First link:** if the shared files are blank or missing, this browser's data seeds them. If they already hold different data than this browser, Atlas asks which side to keep. Nothing is merged; the side you do not pick is saved to `~/Atlas/atlas.backup.json`, which Settings → Import can load.
- **Later reconnects:** Atlas remembers what both sides last agreed on, so edits made while the host was unreachable are pushed silently if the files did not change, and pulled silently if only the files changed. It asks only when both changed.
- **Simultaneous edits** to the same file from two browsers are last-write-wins. Remote changes wait while a dialog or the search or notes box has focus, and a remote notes update is skipped while you are mid-keystroke in that browser.
- **Limits:** messages from the host to a browser cap at 1 MB, so `atlas.json` or `notes.md` beyond roughly 900 KB will not sync (the app tells you). Windows is not supported by the installer.
- Remove it with `python3 native-host/install.py --uninstall` (your data files are kept). Tests: `python3 native-host/test_host.py`.

v0.1 data remains untouched in its older storage key (v0.1 backups are not supported). Export regularly.

Native **Open all** reuses exact matching URLs in the current window, leaves pinned tabs and unrelated groups alone, and creates a tab group. Web preview opens individual links only.

## Install

1. Clone or download this repo.
2. Open `chrome://extensions` (or `brave://extensions`) and enable **Developer mode**.
3. Click **Load unpacked** and select the `extension/` folder in this repo.
4. Open a new tab. Keep the folder in place — moving it changes the extension ID and orphans stored data, so export your JSON backup before relocating.

No server or build step required.

## Update

Replace the files inside your existing installed extension folder with this repo's `extension/` files (`index.html`, `style.css`, `app.js`, `entropy.js`, `sync.js`, `manifest.json`, `favicon.svg`). Reload at `chrome://extensions` or `brave://extensions`, then open a new tab. v0.9 adds the `nativeMessaging` permission, so the browser may ask you to accept it. If you use shared storage, re-run `native-host/install.py` after updating it.
