#!/usr/bin/env python3
"""Protocol tests for atlas_host.py. Run: python3 native-host/test_host.py"""

import json
import os
import queue
import struct
import subprocess
import sys
import tempfile
import threading
import unittest

HOST = os.path.join(os.path.dirname(os.path.abspath(__file__)), "atlas_host.py")


class Client:
    """Speaks the browser's side of the native messaging protocol."""

    def __init__(self, data_dir):
        env = dict(os.environ, ATLAS_DIR=data_dir)
        self.p = subprocess.Popen([sys.executable, HOST], stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.PIPE, env=env)
        self.q = queue.Queue()
        threading.Thread(target=self._pump, daemon=True).start()

    def _pump(self):
        out = self.p.stdout
        while True:
            head = out.read(4)
            if len(head) < 4:
                return
            (n,) = struct.unpack("=I", head)
            self.q.put(json.loads(out.read(n).decode("utf-8")))

    def send(self, obj):
        raw = json.dumps(obj).encode("utf-8")
        self.p.stdin.write(struct.pack("=I", len(raw)) + raw)
        self.p.stdin.flush()

    def recv(self, timeout=5):
        return self.q.get(timeout=timeout)

    def close(self):
        try:
            self.p.stdin.close()
        except OSError:
            pass
        try:
            self.p.wait(timeout=5)
        except subprocess.TimeoutExpired:
            self.p.kill()
        self.p.stdout.close()
        self.p.stderr.close()


class HostTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.dir = os.path.join(self.tmp.name, "Atlas")  # does not exist yet
        self.clients = []

    def tearDown(self):
        for c in self.clients:
            c.close()
        self.tmp.cleanup()

    def client(self):
        c = Client(self.dir)
        self.clients.append(c)
        return c

    def test_hello_on_empty_dir(self):
        c = self.client()
        c.send({"type": "hello"})
        m = c.recv()
        self.assertEqual(m, {"type": "state", "dir": self.dir, "data": None, "notes": None})

    def test_write_creates_dir_and_files_and_acks(self):
        c = self.client()
        c.send({"type": "write", "id": 7, "file": "notes", "body": "héllo\nwörld ✓"})
        self.assertEqual(c.recv(), {"type": "ack", "id": 7})
        with open(os.path.join(self.dir, "notes.md"), encoding="utf-8") as f:
            self.assertEqual(f.read(), "héllo\nwörld ✓")
        c.send({"type": "write", "id": 8, "file": "data", "body": '{"a":1}\n'})
        self.assertEqual(c.recv(), {"type": "ack", "id": 8})
        c.send({"type": "hello"})
        m = c.recv()
        self.assertEqual((m["data"], m["notes"]), ('{"a":1}\n', "héllo\nwörld ✓"))
        self.assertEqual([f for f in os.listdir(self.dir) if ".tmp" in f], [])

    def test_no_echo_to_the_writer_but_other_process_hears_it(self):
        a, b = self.client(), self.client()
        for c in (a, b):
            c.send({"type": "hello"})
            c.recv()
        a.send({"type": "write", "id": 1, "file": "notes", "body": "from a"})
        self.assertEqual(a.recv(), {"type": "ack", "id": 1})
        m = b.recv(timeout=5)
        self.assertEqual(m, {"type": "changed", "file": "notes", "body": "from a"})
        with self.assertRaises(queue.Empty):
            a.recv(timeout=1.5)  # writer never hears its own change

    def test_external_edit_is_pushed(self):
        c = self.client()
        c.send({"type": "write", "id": 1, "file": "data", "body": "one"})
        c.recv()
        with open(os.path.join(self.dir, "atlas.json"), "w", encoding="utf-8") as f:
            f.write("edited in an editor")
        self.assertEqual(c.recv(), {"type": "changed", "file": "data", "body": "edited in an editor"})

    def test_rewriting_identical_content_is_not_a_change(self):
        a, b = self.client(), self.client()
        for c in (a, b):
            c.send({"type": "hello"})
            c.recv()
        a.send({"type": "write", "id": 1, "file": "notes", "body": "same"})
        a.recv()
        self.assertEqual(b.recv()["body"], "same")
        a.send({"type": "write", "id": 2, "file": "notes", "body": "same"})
        a.recv()
        with self.assertRaises(queue.Empty):
            b.recv(timeout=1.5)

    def test_bad_requests_get_errors_and_host_survives(self):
        c = self.client()
        for bad in (
            {"type": "write", "id": 1, "file": "../../etc/passwd", "body": "x"},
            {"type": "write", "id": 2, "file": "notes", "body": 5},
            {"type": "nope"},
        ):
            c.send(bad)
            m = c.recv()
            self.assertEqual(m["type"], "error", bad)
        c.send({"type": "hello"})
        self.assertEqual(c.recv()["type"], "state")
        self.assertFalse(os.path.exists(os.path.join(self.dir, "passwd")))

    def test_backup_is_write_only(self):
        a, b = self.client(), self.client()
        for c in (a, b):
            c.send({"type": "hello"})
            c.recv()
        a.send({"type": "write", "id": 1, "file": "backup", "body": "{}"})
        self.assertEqual(a.recv(), {"type": "ack", "id": 1})
        self.assertTrue(os.path.exists(os.path.join(self.dir, "atlas.backup.json")))
        with self.assertRaises(queue.Empty):
            b.recv(timeout=1.5)

    def test_oversized_file_reports_error_instead_of_dying(self):
        os.makedirs(self.dir)
        with open(os.path.join(self.dir, "notes.md"), "w", encoding="utf-8") as f:
            f.write("x" * 1_000_000)
        c = self.client()
        c.send({"type": "hello"})
        m = c.recv()
        self.assertEqual(m["type"], "error")
        c.send({"type": "write", "id": 1, "file": "data", "body": "ok"})
        self.assertEqual(c.recv(), {"type": "ack", "id": 1})

    def test_exits_when_browser_closes_the_pipe(self):
        c = self.client()
        c.send({"type": "hello"})
        c.recv()
        c.p.stdin.close()
        self.assertEqual(c.p.wait(timeout=5), 0)


if __name__ == "__main__":
    unittest.main(verbosity=2)
