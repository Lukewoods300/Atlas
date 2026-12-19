#!/usr/bin/env python3
"""Install the Atlas native messaging host for Chrome, Brave and other Chromium browsers.

    python3 native-host/install.py --id <EXTENSION_ID> [--id <EXTENSION_ID> ...]
    python3 native-host/install.py --uninstall

Find the extension ID on chrome://extensions or brave://extensions (Developer
mode on). Unpacked extensions loaded from the same folder normally get the same
ID in every Chromium browser; pass --id once per distinct ID otherwise.

What it does:
  * copies atlas_host.py to <data dir>/host/ so moving this repo can't break it
  * writes a small launcher there pinned to the python3 running this script
  * writes a native messaging manifest into each installed browser's
    NativeMessagingHosts directory, allowing only the IDs you pass

The shared data lives in --dir (default ~/Atlas): atlas.json and notes.md.
macOS and Linux only.
"""

import argparse
import json
import os
import re
import shutil
import stat
import sys

HOST_NAME = "com.lukewoods.atlas"
ID_RE = re.compile(r"^[a-p]{32}$")
HERE = os.path.dirname(os.path.abspath(__file__))


def browser_roots():
    home = os.path.expanduser("~")
    if sys.platform == "darwin":
        base = os.path.join(home, "Library", "Application Support")
        return {
            "Chrome": os.path.join(base, "Google", "Chrome"),
            "Brave": os.path.join(base, "BraveSoftware", "Brave-Browser"),
            "Chromium": os.path.join(base, "Chromium"),
            "Edge": os.path.join(base, "Microsoft Edge"),
        }
    if sys.platform.startswith("linux"):
        base = os.environ.get("XDG_CONFIG_HOME") or os.path.join(home, ".config")
        return {
            "Chrome": os.path.join(base, "google-chrome"),
            "Brave": os.path.join(base, "BraveSoftware", "Brave-Browser"),
            "Chromium": os.path.join(base, "chromium"),
            "Edge": os.path.join(base, "microsoft-edge"),
        }
    sys.exit("Unsupported platform: native messaging registration here covers macOS and Linux only.")


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--id", dest="ids", action="append", default=[], metavar="EXTENSION_ID")
    ap.add_argument("--dir", default="~/Atlas", help="shared data directory (default: ~/Atlas)")
    ap.add_argument("--all", action="store_true", help="register for every supported browser, installed or not")
    ap.add_argument("--uninstall", action="store_true", help="remove the manifests and the copied host (data is kept)")
    args = ap.parse_args()

    data_dir = os.path.abspath(os.path.expanduser(args.dir))
    host_dir = os.path.join(data_dir, "host")
    roots = browser_roots()
    targets = {n: r for n, r in roots.items() if args.all or os.path.isdir(r)}

    if args.uninstall:
        for name, root in roots.items():
            m = os.path.join(root, "NativeMessagingHosts", HOST_NAME + ".json")
            if os.path.exists(m):
                os.remove(m)
                print("removed", m)
        shutil.rmtree(host_dir, ignore_errors=True)
        print("removed", host_dir, "(your data files were not touched)")
        return 0

    if not args.ids:
        ap.error("pass at least one --id (see chrome://extensions with Developer mode on)")
    for i in args.ids:
        if not ID_RE.match(i):
            ap.error("not an extension ID (32 letters a-p): %r" % i)
    if not targets:
        sys.exit("No supported browser profile directories found. Use --all to register anyway.")

    os.makedirs(host_dir, exist_ok=True)
    host_py = os.path.join(host_dir, "atlas_host.py")
    shutil.copyfile(os.path.join(HERE, "atlas_host.py"), host_py)
    os.chmod(host_py, 0o755)

    launcher = os.path.join(host_dir, "atlas-host")
    quote = lambda s: "'" + s.replace("'", "'\\''") + "'"
    with open(launcher, "w") as f:
        f.write("#!/bin/sh\nATLAS_DIR=%s\nexport ATLAS_DIR\nexec %s %s\n" % (quote(data_dir), quote(sys.executable), quote(host_py)))
    os.chmod(launcher, os.stat(launcher).st_mode | stat.S_IXUSR | stat.S_IXGRP | stat.S_IXOTH)

    manifest = {
        "name": HOST_NAME,
        "description": "Atlas shared storage",
        "path": launcher,
        "type": "stdio",
        "allowed_origins": ["chrome-extension://%s/" % i for i in args.ids],
    }
    for name, root in targets.items():
        d = os.path.join(root, "NativeMessagingHosts")
        os.makedirs(d, exist_ok=True)
        with open(os.path.join(d, HOST_NAME + ".json"), "w") as f:
            json.dump(manifest, f, indent=2)
            f.write("\n")
        print("registered for %-8s %s" % (name, d))

    print("\nhost:      ", launcher)
    print("python:    ", sys.executable)
    print("data dir:  ", data_dir)
    print("extension: ", ", ".join(args.ids))
    print("\nReload Atlas at chrome://extensions / brave://extensions, then open a new tab in each browser.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
