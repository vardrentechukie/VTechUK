#!/bin/sh
set -e
freshclam --stdout --quiet || true
freshclam -d --checks=12 --stdout || true
clamd --foreground=false
python3 - <<'PY'
import socket, sys, time
for _ in range(180):
    try:
        with socket.create_connection(("127.0.0.1", 3310), timeout=2) as s:
            s.sendall(b"zPING\0")
            if s.recv(16).startswith(b"PONG"): sys.exit(0)
    except OSError:
        pass
    time.sleep(1)
sys.exit("clamd did not start")
PY
exec python3 /scanner/server.py
