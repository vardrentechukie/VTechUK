"""POST /scan with the file as the body; answers {"clean": true} or {"clean": false, "found": "<signature>"}. Cloud Run checks the caller's
identity before a request reaches this. The file is streamed to clamd and never written to disk."""
import json, os, socket, struct
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

LIMIT = 30 * 1024 * 1024

def scan(stream, length):
    with socket.create_connection(("127.0.0.1", 3310), timeout=120) as s:
        s.sendall(b"zINSTREAM\0")
        left = length
        while left > 0:
            chunk = stream.read(min(65536, left))
            if not chunk:
                break
            s.sendall(struct.pack("!L", len(chunk)) + chunk)
            left -= len(chunk)
        s.sendall(struct.pack("!L", 0))
        reply = b""
        while not reply.endswith(b"\0"):
            part = s.recv(4096)
            if not part:
                break
            reply += part
    text = reply.rstrip(b"\0").decode("utf-8", "replace")
    if text.endswith("OK"):
        return {"clean": True}
    if text.endswith("FOUND"):
        return {"clean": False, "found": text.split(": ", 1)[-1][:-6].strip()}
    raise RuntimeError(text)

class Handler(BaseHTTPRequestHandler):
    def answer(self, code, body):
        data = json.dumps(body).encode()
        self.send_response(code)
        self.send_header("content-type", "application/json")
        self.send_header("content-length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)
    def do_GET(self):
        self.answer(200 if self.path == "/health" else 404, {"ok": self.path == "/health"})
    def do_POST(self):
        if self.path != "/scan":
            return self.answer(404, {"error": "not found"})
        length = int(self.headers.get("content-length") or 0)
        if length <= 0 or length > LIMIT:
            return self.answer(413, {"error": "size"})
        try:
            self.answer(200, scan(self.rfile, length))
        except Exception as error:
            self.answer(503, {"error": str(error)[:200]})
    def log_message(self, *args):
        pass

ThreadingHTTPServer(("0.0.0.0", int(os.environ.get("PORT", "8080"))), Handler).serve_forever()
