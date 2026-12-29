# HeatMapHero

See where your WiFi is strong, where it is weak, and where to put your router.

Draw your floor plan, walk around with your laptop, and click where you are standing. HeatMapHero measures the connection at each spot and turns it into a heat map. It is free and runs on your own computer: macOS, Windows or Linux.

**[Download](#download)** or [run it from source](#run-from-source)

![Measuring spots on a floor plan while the heat map fills in](docs/measure.gif)

## Download

Get the file for your system from the **[latest release](https://github.com/nullrid3r/HeatMapHero/releases/latest)**. You do not need Python or anything else.

| System | File ending in |
| --- | --- |
| Mac with Apple silicon (M1 or newer) | `aarch64.dmg` |
| Mac with Intel | `x64.dmg` |
| Windows | `x64-setup.exe` |
| Ubuntu, Debian | `amd64.deb` |
| Fedora | `x86_64.rpm` |

**The first time you open it,** your system will warn you, because the app is not signed with a paid Apple or Microsoft certificate:

- **Mac:** try to open the app and close the warning. Then go to **System Settings > Privacy & Security**, scroll down and click **Open Anyway**. The button is there for about an hour after you try.
- **Windows:** click **More info**, then **Run anyway**.

The Mac app has been tested with real WiFi. The Windows and Linux apps are new and still need testing on real computers. If you try one, [tell us how it went](https://github.com/nullrid3r/HeatMapHero/issues).

## Run from source

You need [Python](https://www.python.org/downloads/) 3.10 or newer and a computer with WiFi.

**macOS and Linux**

```bash
git clone https://github.com/nullrid3r/HeatMapHero.git
cd HeatMapHero
python3 -m venv .venv
source .venv/bin/activate
pip install -r requirements.txt
python web_app.py
```

**Windows**

```bat
git clone https://github.com/nullrid3r/HeatMapHero.git
cd HeatMapHero
py -m venv .venv
.venv\Scripts\activate
pip install -r requirements.txt
python web_app.py
```

Then open <http://127.0.0.1:5000>.

On a Mac, AirPlay often uses port 5000 already. If the page does not open, choose another port and open that one instead:

```bash
HMH_PORT=5002 python web_app.py
```

### Build the desktop app

Install [Node.js](https://nodejs.org) and [Rust](https://rustup.rs), then run:

```bash
python3 desktop/build.py
```

On Linux, install [these packages](https://v2.tauri.app/start/prerequisites/#linux) first. The installer appears in `desktop/src-tauri/target/release/bundle/`: a `.dmg` on Mac, an `.exe` on Windows, and a `.deb` and `.rpm` on Linux. The computer you install it on does not need Python.

## How it works

### 1. Add your floor plan

Draw it by dragging rooms, doors, windows and routers onto the grid, or upload an image. You can set the material of each wall and add more floors.

![Drawing a floor plan with rooms, doors and a router](docs/draw.gif)

### 2. Measure

Take your laptop to a spot, click that spot on the plan, and wait a few seconds. Five or more readings, spread out, give a reliable map. Switch between signal, latency, packet loss and more at the top.

### 3. Find better spots for your router

Open **Optimize**, mark the places where good WiFi matters most, and let HeatMapHero look for better positions. Save the result as a new version, move your equipment, and measure again to compare.

![Finding better positions for a router and a mesh node](docs/optimize.gif)

The recordings show a made-up home with sample readings.

## What you can do

- **Versions:** keep several setups of the same place, each with its own name, equipment and readings.
- **Estimate:** see the expected signal from your walls, floors and equipment before you measure. It is an approximation, and it gets better with readings.
- **Export:** save the map as an image.
- **Settings:** three themes, English or Spanish, color-blind safe colors, and more.

## Optional extras

### Speed tests

Install [iperf3](https://iperf.fr/iperf-download.php) on this computer and on another one in your network, ideally connected by cable. On the other one, run:

```bash
iperf3 -s
```

Then turn on **Speed test** in the app and enter that computer's IP address.

### Suggestions from an AI model

Claude or DeepSeek can also suggest positions, taking into account notes such as "the internet cable is by the window". Connect one in **Settings > Optimize** with your own API key. Each question uses credits from your account.

The app sends your plan, equipment, points of interest, estimated signal and note. It never sends your network name or readings.

## Your data

Everything stays on your computer, including API keys. In the browser version it is in the `web_data/` folder, which Git ignores. The desktop app has its own folder, shown in **Settings > Export and data**.

To back up your scans, or move them from one version to the other, copy the `scans` folder.

## If something goes wrong

| Problem | What to do |
| --- | --- |
| No signal is read | Check that WiFi is on and connected. On Linux, install `iw`. On Windows 11, turn on Location services, which it requires to share WiFi details. You can choose the adapter in **Settings > Measuring**. |
| The network name is hidden | macOS hides it from apps like this one. Measurements still work. |
| Speed test fails | Check that `iperf3 -s` is running on the other computer and that a firewall is not blocking port 5201. |

## Project layout

| Path | What it is |
| --- | --- |
| `web_app.py` | Server for the web app |
| `web/` | The page itself: plain HTML, CSS and JavaScript, with no build step |
| `desktop/` | The desktop app: a [Tauri](https://tauri.app) window that starts the same server |
| `ai_models.py` | Connection to Claude and DeepSeek |
| `wifianalizer/` | Measures WiFi on macOS, Windows and Linux. [Also works from the terminal](wifianalizer/README.md) |
| `hmh.py`, `gui/`, `core/` | The first version of HeatMapHero, with a simpler interface. Start it with `python hmh.py`. It needs Tk: `brew install python-tk` on macOS, `sudo apt install python3-tk` on Ubuntu |

## Contributing

Ideas, bug reports and pull requests are welcome. Start with [CONTRIBUTING.md](CONTRIBUTING.md) or a [good first issue](https://github.com/nullrid3r/HeatMapHero/labels/good%20first%20issue).

## License

[MIT](LICENSE). The Archivo font has its own [open license](web/static/fonts/OFL.txt).
