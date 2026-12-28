"""
The server inside the desktop app.

Tauri starts this program, reads the port from its first line of output and opens
it in a window. It stops when its standard input closes, which happens when the
app quits, even if it crashes.
"""

import os
import socket
import sys
import threading

HOST = "127.0.0.1"
# Always the same port when possible: the window stores its settings per address.
PORTS = [47653, 47654, 47655, 0]


def fix_environment():
    """Apps opened from an icon get a shorter environment than a terminal."""
    if sys.platform != "win32":
        extra = ["/opt/homebrew/bin", "/usr/local/bin", "/usr/bin", "/bin", "/usr/sbin", "/sbin"]
        path = [p for p in os.environ.get("PATH", "").split(os.pathsep) if p]
        os.environ["PATH"] = os.pathsep.join(path + [p for p in extra if p not in path])
        import certifi
        os.environ.setdefault("SSL_CERT_FILE", certifi.where())
    if sys.platform.startswith("linux"):
        # ping, iw and iperf3 must use the system's libraries, not the ones packed here.
        original = os.environ.pop("LD_LIBRARY_PATH_ORIG", None)
        os.environ.pop("LD_LIBRARY_PATH", None)
        if original:
            os.environ["LD_LIBRARY_PATH"] = original


def in_use(port):
    # Windows lets two programs listen on the same port, so ask first.
    with socket.socket() as s:
        s.settimeout(0.3)
        return s.connect_ex((HOST, port)) == 0


def make_server(app):
    from werkzeug.serving import make_server as make
    for port in PORTS:
        if port and in_use(port):
            continue
        try:
            return make(HOST, port, app, threaded=True)
        except (OSError, SystemExit):      # werkzeug exits when the port is taken
            continue
    raise RuntimeError("No free port")


def quit_with_app():
    while sys.stdin.buffer.read(4096):
        pass
    os._exit(0)


def main():
    fix_environment()
    from web_app import app
    server = make_server(app)
    threading.Thread(target=quit_with_app, daemon=True).start()
    print(f"READY {server.server_port}", flush=True)
    server.serve_forever()


if __name__ == "__main__":
    main()
