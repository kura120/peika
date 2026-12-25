// The camera for Home by hand, asked for by Koro's own page.
//
// WebView2 asks the user itself the first time a page wants the camera, in a
// box of its own that names an address ("tauri.localhost") and that the bar's
// see-through window has no room for. The user has just clicked the hand button,
// and the page asks for nothing before that, so for the page of the app the
// answer here is yes. Every other address, and every other permission, is left
// to WebView2. Windows' own camera switch still comes first.

use tauri::{AppHandle, Url};
use webview2_com::Microsoft::Web::WebView2::Win32::{
    COREWEBVIEW2_PERMISSION_KIND, COREWEBVIEW2_PERMISSION_KIND_CAMERA, COREWEBVIEW2_PERMISSION_STATE_ALLOW,
};
use webview2_com::{take_pwstr, PermissionRequestedEventHandler};
use wv2_core::PWSTR;

use crate::island;

/// Whether an address is the app's own page. `server`: the development server,
/// of a build that has one.
fn own_page(address: &str, server: Option<&Url>) -> bool {
    let Ok(url) = Url::parse(address) else { return false };
    let app = matches!((url.scheme(), url.host_str()), ("http" | "https", Some("tauri.localhost"))) && url.port().is_none();
    app || server.is_some_and(|server| server.origin() == url.origin())
}

pub fn install(app: &AppHandle) {
    let Some(win) = island::window(app) else { return };
    #[cfg(dev)]
    let server = app.config().build.dev_url.clone();
    #[cfg(not(dev))]
    let server: Option<Url> = None;
    // SAFETY: `with_webview` runs this closure on the window's own (main) thread, where the WebView2 controller and every interface
    // taken from it live, which COM requires of single-threaded-apartment objects. The pointers handed to the calls are locals
    // (`kind`, `uri`, `token`) that outlive each call; `take_pwstr` takes ownership of the string the request gave us and frees it
    // once. The handler is reference counted by WebView2, so it stays alive after this closure ends.
    let result = win.with_webview(move |webview| unsafe {
        let core = match webview.controller().CoreWebView2() {
            Ok(core) => core,
            Err(err) => {
                crate::log::line(format!("camera: no webview: {err}"));
                return;
            }
        };
        let handler = PermissionRequestedEventHandler::create(Box::new(move |_, args| {
            let Some(args) = args else { return Ok(()) };
            let mut kind = COREWEBVIEW2_PERMISSION_KIND::default();
            args.PermissionKind(&mut kind)?;
            if kind != COREWEBVIEW2_PERMISSION_KIND_CAMERA {
                return Ok(());
            }
            let mut uri = PWSTR::null();
            args.Uri(&mut uri)?;
            if own_page(&take_pwstr(uri), server.as_ref()) {
                args.SetState(COREWEBVIEW2_PERMISSION_STATE_ALLOW)?;
            }
            Ok(())
        }));
        let mut token = 0i64;
        if let Err(err) = core.add_PermissionRequested(&handler, &mut token) {
            crate::log::line(format!("camera: cannot answer for the page: {err}"));
        }
    });
    if let Err(err) = result {
        crate::log::line(format!("camera: {err}"));
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_the_apps_own_page_gets_the_camera() {
        assert!(own_page("http://tauri.localhost/", None));
        assert!(own_page("https://tauri.localhost/index.html", None));
        for other in ["https://tauri.localhost.example.com/", "http://tauri.localhost:81/", "https://example.com/", "http://localhost:1420/", "file:///c:/a.html", ""] {
            assert!(!own_page(other, None), "{other}");
        }
        let server = Url::parse("http://localhost:1420").unwrap();
        assert!(own_page("http://localhost:1420/", Some(&server)));
        assert!(!own_page("http://localhost:1421/", Some(&server)));
    }
}
