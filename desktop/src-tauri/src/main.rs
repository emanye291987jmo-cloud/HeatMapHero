// Opens HeatMap Hero in its own window. The app itself is the Python server
// packed in resources/server; this starts it, shows it and stops it.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use std::fs::{self, File};
use std::io::{BufRead, BufReader};
use std::path::Path;
use std::process::{Child, Command, Stdio};
use std::sync::Mutex;
use std::thread;

use tauri::{AppHandle, Manager, RunEvent, WebviewWindow};

struct Server(Mutex<Option<Child>>);

type Outcome<T> = Result<T, Box<dyn std::error::Error>>;

fn start_server(app: &AppHandle) -> Outcome<Child> {
    let paths = app.path();
    let folder = paths.resource_dir()?.join("server");
    let program = folder.join(if cfg!(windows) { "heatmap-server.exe" } else { "heatmap-server" });
    let (data, logs) = (paths.app_data_dir()?, paths.app_log_dir()?);
    fs::create_dir_all(&data)?;
    fs::create_dir_all(&logs)?;

    let mut command = Command::new(plain(&program));
    command
        .env("HMH_DATA_DIR", &data)
        .env("HMH_DOWNLOADS_DIR", paths.download_dir().unwrap_or_else(|_| data.join("exports")))
        .stdin(Stdio::piped()) // closes with this app, which tells the server to stop
        .stdout(Stdio::piped())
        .stderr(File::create(logs.join("server.log"))?);
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        command.creation_flags(CREATE_NO_WINDOW);
    }
    command.spawn().map_err(|e| format!("{}: {e}", program.display()).into())
}

/// Windows resource paths start with `\\?\`, which many programs do not understand.
fn plain(path: &Path) -> String {
    let text = path.to_string_lossy();
    text.strip_prefix(r"\\?\").unwrap_or(&text).to_owned()
}

fn show_error(window: &WebviewWindow, detail: &str) {
    let text = format!("HeatMap Hero could not start. {detail}");
    let _ = window.eval(format!(
        "document.body.className = 'failed'; document.getElementById('text').textContent = {}",
        serde_json::json!(text)
    ));
}

/// Wait for the server to say which port it uses, then show it.
fn open_when_ready(app: AppHandle, window: WebviewWindow) {
    let mut child = match start_server(&app) {
        Ok(child) => child,
        Err(e) => return show_error(&window, &e.to_string()),
    };
    let output = child.stdout.take().expect("stdout is piped");
    *app.state::<Server>().0.lock().unwrap() = Some(child);

    let mut lines = BufReader::new(output).lines().map_while(Result::ok);
    let port = lines.find_map(|line| line.strip_prefix("READY ")?.trim().parse::<u16>().ok());
    match port {
        Some(port) => {
            let url = format!("http://127.0.0.1:{port}/").parse().expect("valid address");
            if let Err(e) = window.navigate(url) {
                show_error(&window, &e.to_string());
            }
            lines.for_each(drop); // keep reading so the server never blocks on a full pipe
        }
        None => {
            let log = app.path().app_log_dir().map(|p| p.join("server.log").display().to_string());
            show_error(&window, &format!("Details: {}", log.unwrap_or_default()));
        }
    }
}

fn main() {
    tauri::Builder::default()
        // Opening the app twice shows the window that is already open.
        .plugin(tauri_plugin_single_instance::init(|app, _, _| {
            if let Some(window) = app.get_webview_window("main") {
                let _ = window.unminimize();
                let _ = window.set_focus();
            }
        }))
        .manage(Server(Mutex::new(None)))
        .setup(|app| {
            let window = app.get_webview_window("main").expect("main window");
            let handle = app.handle().clone();
            thread::spawn(move || open_when_ready(handle, window));
            Ok(())
        })
        .build(tauri::generate_context!())
        .expect("could not open the window")
        .run(|app, event| {
            if let RunEvent::Exit = event {
                if let Some(mut child) = app.state::<Server>().0.lock().unwrap().take() {
                    let _ = child.kill();
                    let _ = child.wait();
                }
            }
        });
}
