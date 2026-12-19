#!/usr/bin/env python3
"""Atlas native messaging host.

Gives the Atlas extension one shared set of files that every Chromium browser
(Chrome, Brave, ...) reads and writes, so links, collections and notes stay in
sync across browsers.

    <ATLAS_DIR>/atlas.json   links, pages, collections, theme (JSON)
    <ATLAS_DIR>/notes.md     the one notes file (plain UTF-8 text)
    <ATLAS_DIR>/atlas.backup.json   the losing side of a first-link conflict (write-only)

ATLAS_DIR defaults to ~/Atlas. The host does no parsing of file contents: the
extension owns the format, the host moves text and reports changes.

Protocol (Chrome native messaging: 4-byte native-endian length + UTF-8 JSON):

  extension -> host
    {"type": "hello"}
    {"type": "write", "id": <any>, "file": "data" | "notes" | "backup", "body": <str>}

  host -> extension
    {"type": "state",   "dir": <str>, "data": <str|null>, "notes": <str|null>}
    {"type": "ack",     "id": <any>}
    {"type": "error",   "id": <any|null>, "message": <str>}
    {"type": "changed", "file": "data" | "notes", "body": <str>}

"changed" is sent when a file changes on disk and the new content is not what
this process last wrote, so a writer never hears its own echo. stdout carries
protocol frames only; diagnostics go to stderr.
"""

import hashlib
import json
import os
import struct
import sys
import threading
import time

POLL_SECONDS = 0.5
# Browsers reject host->browser messages over 1 MiB; stay clear of it.
MAX_OUT = 900_000
# Browser->host messages may be large, but nothing legitimate is near this.
MAX_IN = 16_000_000
MAX_BODY = 8_000_000

FILES = {"data": "atlas.json", "notes": "notes.md", "backup": "atlas.backup.json"}
# Files other processes may change under us. "backup" is write-only.
WATCHED = ("data", "notes")

out_lock = threading.Lock()
state_lock = threading.Lock()
# file key -> sha256 of the last content this process wrote or reported
known = {}


def data_dir():
    return os.path.abspath(os.path.expanduser(os.environ.get("ATLAS_DIR") or "~/Atlas"))


def path_of(key):
    return os.path.join(data_dir(), FILES[key])


def log(*args):
    print("atlas-host:", *args, file=sys.stderr, flush=True)


def digest(text):
    return hashlib.sha256(text.encode("utf-8")).hexdigest()


def send(obj):
    raw = json.dumps(obj, ensure_ascii=False, separators=(",", ":")).encode("utf-8")
    if len(raw) > MAX_OUT:
        raise ValueError("message exceeds %d bytes" % MAX_OUT)
    with out_lock:
        sys.stdout.buffer.write(struct.pack("=I", len(raw)))
        sys.stdout.buffer.write(raw)
        sys.stdout.buffer.flush()


def read_exact(n):
    buf = b""
    while len(buf) < n:
        chunk = sys.stdin.buffer.read(n - len(buf))
        if not chunk:
            return None
        buf += chunk
    return buf


def read_message():
    head = read_exact(4)
    if head is None:
        return None
    (length,) = struct.unpack("=I", head)
    if length > MAX_IN:
        raise ValueError("incoming message too large")
    raw = read_exact(length)
    if raw is None:
        return None
    return json.loads(raw.decode("utf-8"))


def read_file(key):
    try:
        with open(path_of(key), "r", encoding="utf-8", newline="") as f:
            return f.read()
    except FileNotFoundError:
        return None


def write_file(key, text):
    os.makedirs(data_dir(), exist_ok=True)
    target = path_of(key)
    tmp = "%s.tmp%d" % (target, os.getpid())
    try:
        with open(tmp, "w", encoding="utf-8", newline="") as f:
            f.write(text)
            f.flush()
            os.fsync(f.fileno())
        os.replace(tmp, target)
    finally:
        if os.path.exists(tmp):
            try:
                os.remove(tmp)
            except OSError:
                pass


def handle(msg):
    kind = msg.get("type") if isinstance(msg, dict) else None
    if kind == "hello":
        data, notes = read_file("data"), read_file("notes")
        with state_lock:
            for key, text in (("data", data), ("notes", notes)):
                if text is not None:
                    known[key] = digest(text)
        try:
            send({"type": "state", "dir": data_dir(), "data": data, "notes": notes})
        except ValueError:
            send({"type": "error", "id": None, "message": "files in %s are too large to sync (limit %d bytes)" % (data_dir(), MAX_OUT)})
    elif kind == "write":
        key, body, mid = msg.get("file"), msg.get("body"), msg.get("id")
        if key not in FILES or not isinstance(body, str) or len(body) > MAX_BODY:
            send({"type": "error", "id": mid, "message": "bad write request"})
            return
        try:
            with state_lock:
                write_file(key, body)
                known[key] = digest(body)
        except OSError as e:
            send({"type": "error", "id": mid, "message": "write failed: %s" % e})
            return
        send({"type": "ack", "id": mid})
    else:
        send({"type": "error", "id": None, "message": "unknown message type"})


def watch():
    """Report files changed by someone else (another browser, an editor)."""
    sig = {}
    while True:
        time.sleep(POLL_SECONDS)
        for key in WATCHED:
            try:
                st = os.stat(path_of(key))
            except OSError:
                sig.pop(key, None)
                continue
            now = (st.st_mtime_ns, st.st_size)
            if sig.get(key) == now:
                continue
            sig[key] = now
            # Read and compare under the lock so a concurrent write by this
            # process can never be reported back as a stale "changed".
            with state_lock:
                try:
                    text = read_file(key)
                except (OSError, UnicodeDecodeError):
                    continue
                if text is None or known.get(key) == digest(text):
                    continue
                known[key] = digest(text)
            try:
                send({"type": "changed", "file": key, "body": text})
            except ValueError as e:
                send({"type": "error", "id": None, "message": "%s: %s" % (FILES[key], e)})
            except (BrokenPipeError, OSError):
                os._exit(0)


def main():
    threading.Thread(target=watch, daemon=True).start()
    while True:
        try:
            msg = read_message()
        except (ValueError, UnicodeDecodeError) as e:
            log("bad frame:", e)
            return 1
        if msg is None:
            return 0
        try:
            handle(msg)
        except (BrokenPipeError, OSError) as e:
            log("pipe closed:", e)
            return 0
        except Exception as e:  # keep the host alive on a bad message
            log("handler error:", repr(e))
            try:
                send({"type": "error", "id": None, "message": "internal error"})
            except Exception:
                return 1


if __name__ == "__main__":
    try:
        code = main()
    finally:
        sys.stdout.flush()
    os._exit(code or 0)
