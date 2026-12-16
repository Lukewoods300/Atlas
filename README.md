# Atlas

**A local-first new-tab page for organizing your links — categories, collections, notes, and search, with no server and no account.**

<!-- Screenshot: save as docs/screenshot.png, then uncomment the next line -->
<!-- ![Atlas new-tab page](docs/screenshot.png) -->

Empty by default. Categories live in the sidebar; each category contains collections, and each collection opens its own page. Home supports loose links and collections. Add links inside a collection, or move existing links with Edit.

The header searches links, collections, categories, and notes. Click the notes icon to show or hide the page's notes; use + to add a note. Notes save automatically. Drag the divider to resize the notes panel, or focus it and use the arrow keys. Reduced-motion preferences disable the header animation.

Settings contains light/dark themes and JSON export/import. Existing v0.2 links migrate automatically; named groups become Home collections. Data stays separate in each browser, and v0.1 data remains untouched in its older storage key (v0.1 backups are not supported). Export regularly — multiple simultaneous editing tabs use last-write-wins storage.

Native **Open all** reuses exact matching URLs in the current window, leaves pinned tabs and unrelated groups alone, and creates a tab group. Web preview opens individual links only.

## Install

1. Clone or download this repo.
2. Open `chrome://extensions` (or `brave://extensions`) and enable **Developer mode**.
3. Click **Load unpacked** and select the `extension/` folder in this repo.
4. Open a new tab. Keep the folder in place — moving it changes the extension ID and orphans stored data, so export your JSON backup before relocating.

No server or build step required.

## Update

Replace `index.html`, `style.css`, `app.js`, and `manifest.json` inside your existing installed extension folder with this repo's `extension/` files. Reload at `chrome://extensions` or `brave://extensions`, then open a new tab.
