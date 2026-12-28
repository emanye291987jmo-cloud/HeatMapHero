# PyInstaller recipe: turns server.py and Python itself into build/server/heatmap-server
import os

ROOT = os.path.dirname(SPECPATH)

a = Analysis(
    ["server.py"],
    pathex=[ROOT, os.path.join(ROOT, "wifianalizer")],
    datas=[(os.path.join(ROOT, "web"), "web"),
           (os.path.join(ROOT, "wifianalizer", "wifi_analyzer.py"), "wifianalizer")],
    hiddenimports=["wifi_analyzer"],       # loaded by path in web_app.py
    excludes=["tkinter", "numpy", "matplotlib", "scipy", "PIL"],
)
exe = EXE(
    PYZ(a.pure), a.scripts,
    name="heatmap-server",
    exclude_binaries=True,
    append_pkg=False,                      # Linux packaging tools rewrite the program and would lose it
    console=True,                          # Tauri hides it; programs it starts then stay hidden too
)
COLLECT(exe, a.binaries, a.datas, name="server")
