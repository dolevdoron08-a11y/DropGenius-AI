// DropGenius AI for the computer: one window that opens the real app. It keeps no keys and no data of its own.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]
use tauri::{
    menu::{MenuBuilder, SubmenuBuilder},
    utils::config::BackgroundThrottlingPolicy,
    webview::{DownloadEvent, NewWindowResponse},
    Manager, Url, WebviewUrl, WebviewWindowBuilder,
};
use tauri_plugin_opener::OpenerExt;

const HOME: &str = "https://your-app.example.com/desktop";

/// A free name in the Downloads folder, so an older video is never written over.
fn free_name(dir: &std::path::Path, name: &str) -> std::path::PathBuf {
    let name: String = name.chars().map(|c| if c.is_alphanumeric() || " ._-".contains(c) { c } else { '-' }).collect();
    let name = name.trim_matches(|c| c == '.' || c == ' ');
    let name = if name.is_empty() { "video.mp4" } else { name };
    let (stem, ext) = name.rsplit_once('.').unwrap_or((name, "mp4"));
    let mut path = dir.join(format!("{stem}.{ext}"));
    let mut n = 2;
    while path.exists() {
        path = dir.join(format!("{stem} {n}.{ext}"));
        n += 1;
    }
    path
}

fn main() {
    tauri::Builder::default()
        // Opening it twice brings the first window forward, so two windows never make the same video.
        .plugin(tauri_plugin_single_instance::init(|app, _, _| {
            if let Some(w) = app.get_webview_window("main") {
                let _ = w.unminimize();
                let _ = w.show();
                let _ = w.set_focus();
            }
        }))
        .plugin(tauri_plugin_opener::init())
        .setup(|app| {
            // Only used to test the app against a page on the same computer.
            let test = std::env::var("DROPGENIUS_TEST_URL").ok().and_then(|u| u.parse::<Url>().ok()).filter(|u| matches!(u.host_str(), Some("localhost" | "127.0.0.1")));
            let start = test.map(WebviewUrl::External).unwrap_or(WebviewUrl::App("index.html".into()));

            let go = SubmenuBuilder::new(app, "Go").text("home", "DropGenius home").text("back", "Back").text("reload", "Reload").build()?;
            let edit = SubmenuBuilder::new(app, "Edit").undo().redo().separator().cut().copy().paste().select_all().build()?;
            let own = SubmenuBuilder::new(app, "DropGenius AI").minimize().separator().quit().build()?;
            app.set_menu(MenuBuilder::new(app).items(&[&own, &edit, &go]).build()?)?;
            app.on_menu_event(|app, e| {
                let Some(w) = app.get_webview_window("main") else { return };
                let _ = match e.id().as_ref() {
                    "home" => HOME.parse().map(|u| w.navigate(u)).unwrap_or(Ok(())),
                    "back" => w.eval("history.back()"),
                    "reload" => w.eval("location.reload()"),
                    _ => Ok(()),
                };
            });

            let (opener, saver) = (app.handle().clone(), app.handle().clone());
            let window = WebviewWindowBuilder::new(app, "main", start)
                .title("DropGenius AI")
                .inner_size(1240.0, 840.0)
                .min_inner_size(400.0, 600.0)
                .prevent_overflow()
                .center()
                .background_color(tauri::window::Color(7, 11, 29, 255))
                // A video that is being made goes on while the window is covered or minimised.
                .background_throttling(BackgroundThrottlingPolicy::Disabled)
                .on_navigation(|u| matches!(u.scheme(), "https" | "tauri" | "about" | "blob" | "data") || matches!(u.host_str(), Some("localhost" | "127.0.0.1" | "tauri.localhost")))
                // Links that open a new window go to the normal browser.
                .on_new_window(move |u, _| {
                    if matches!(u.scheme(), "https" | "mailto") {
                        let _ = opener.opener().open_url(u.as_str(), None::<&str>);
                    }
                    NewWindowResponse::Deny
                })
                .on_download(move |_, e| {
                    match e {
                        DownloadEvent::Requested { url, destination } => {
                            if let Ok(dir) = saver.path().download_dir() {
                                let name = url.query_pairs().find(|(k, v)| k == "download" && !v.is_empty()).map(|(_, v)| v.into_owned()).or_else(|| destination.file_name().map(|n| n.to_string_lossy().into_owned())).unwrap_or_default();
                                *destination = free_name(&dir, &name);
                            }
                        }
                        DownloadEvent::Finished { path: Some(p), success: true, .. } => {
                            let _ = saver.opener().reveal_item_in_dir(p);
                        }
                        _ => {}
                    }
                    true
                });
            #[cfg(windows)]
            let window = window.additional_browser_args("--disable-features=msWebOOUI,msPdfOOUI --disable-background-timer-throttling --disable-renderer-backgrounding --disable-backgrounding-occluded-windows");
            window.build()?;
            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("DropGenius AI could not start");
}
