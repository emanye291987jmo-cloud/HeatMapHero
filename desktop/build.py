#!/usr/bin/env python3
"""
Build the desktop app for the system this runs on:

    python3 desktop/build.py

Needs Python 3.10+, Node.js and Rust. The installers end up in
desktop/src-tauri/target/release/bundle/. Anything after the command goes to
Tauri, for example --bundles app.
"""

import json
import os
import shutil
import subprocess
import sys
import tempfile
import urllib.request
import venv

HERE = os.path.dirname(os.path.abspath(__file__))
ENV = os.path.join(HERE, ".venv")
PYTHON = os.path.join(ENV, "Scripts", "python.exe") if os.name == "nt" else os.path.join(ENV, "bin", "python")
TAURI_CLI = "@tauri-apps/cli@2.13.1"


def run(*command):
    print("+", " ".join(command), flush=True)
    subprocess.run(command, cwd=HERE, check=True)


def check_server():
    """Start the packed server the way the app does, and make sure it answers and stops."""
    program = os.path.join(HERE, "build", "server", "heatmap-server" + (".exe" if os.name == "nt" else ""))
    with tempfile.TemporaryDirectory() as data:
        env = dict(os.environ, HMH_DATA_DIR=data, HMH_DOWNLOADS_DIR=data)
        server = subprocess.Popen([program], env=env, stdin=subprocess.PIPE, stdout=subprocess.PIPE, text=True)
        try:
            ready = server.stdout.readline().split()
            if ready[:1] != ["READY"]:
                sys.exit("The packed server did not start.")
            base = f"http://127.0.0.1:{ready[1]}"
            for path in ("/", "/static/js/app.js", "/static/css/style.css", "/api/ai"):
                urllib.request.urlopen(base + path, timeout=30).close()
            with urllib.request.urlopen(base + "/api/state", timeout=30) as reply:
                state = json.load(reply)
            print("Packed server works. System:", state["os"], "adapters:", state["adapters"], flush=True)
            server.stdin.close()
            server.wait(timeout=10)
        finally:
            server.kill()


def main():
    npx = shutil.which("npx")
    if not npx or not shutil.which("cargo"):
        sys.exit("Install Node.js (nodejs.org) and Rust (rustup.rs) first.")
    if not os.path.exists(PYTHON):
        venv.create(ENV, with_pip=True)
    run(PYTHON, "-m", "pip", "install", "--quiet", "--disable-pip-version-check", "-r", "requirements.txt")
    run(PYTHON, "-m", "PyInstaller", "--noconfirm", "--clean", "--log-level", "WARN",
        "--distpath", "build", "--workpath", os.path.join("build", "work"), "server.spec")
    check_server()
    run(npx, "--yes", TAURI_CLI, "build", *sys.argv[1:])


if __name__ == "__main__":
    main()
