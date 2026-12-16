# Atlas 0.3

Empty by default. Categories live in the sidebar. Each category contains collections; each collection opens its own page. Home supports loose links and collections. Add links inside a collection or move existing links with Edit.

The header searches links, collections, categories, and notes. Click the notes icon to show or hide the page's notes. Use + to add a note. Notes save automatically. Drag the divider to resize the notes panel; focus it and use arrow keys for keyboard resizing. Individual notes resize vertically. Reduced-motion preferences disable the header animation.

Settings contains light/dark themes and JSON export/import. Existing v0.2 links migrate automatically; named groups become Home collections. Data remains separate in each browser. v0.1 data remains untouched in its older storage key. v0.1 backups are not supported. Export regularly. Multiple simultaneous editing tabs use last-write-wins storage.

## Update extension

Replace index.html, style.css, app.js, and manifest.json inside your existing installed extension folder with this archive's extension files. Reload at chrome://extensions or brave://extensions, then open a new tab. Keep the extension folder in place. No server or build step required.

Native Open all works inside the extension: it reuses exact matching URLs in the current window, leaves pinned tabs and unrelated groups alone, and creates a tab group. Web preview opens individual links only.

## Install (fresh)

1. Clone or download this repo.
2. Open `chrome://extensions` (or `brave://extensions`) and enable Developer mode.
3. Click **Load unpacked** and select the `extension/` folder in this repo.
4. Open a new tab. Keep the folder in place — moving it changes the extension ID and orphans stored data, so export your JSON backup before relocating.
