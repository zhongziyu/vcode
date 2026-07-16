#[cfg(target_os = "linux")]
pub fn prepare_webview_runtime() {
    use webkit2gtk::{NetworkProxyMode, WebContext, WebContextExt, WebsiteDataManagerExt};

    if let Some(context) = WebContext::default() {
        if let Some(data_manager) = context.website_data_manager() {
            data_manager.set_network_proxy_settings(NetworkProxyMode::NoProxy, None);
        }
    }
}

#[cfg(target_os = "linux")]
pub fn prepare_webview_window<R: tauri::Runtime>(
    window: &tauri::WebviewWindow<R>,
) -> tauri::Result<()> {
    use webkit2gtk::{NetworkProxyMode, WebContextExt, WebViewExt, WebsiteDataManagerExt};

    window.with_webview(|webview| {
        if let Some(context) = webview.inner().context() {
            if let Some(data_manager) = context.website_data_manager() {
                data_manager.set_network_proxy_settings(NetworkProxyMode::NoProxy, None);
            }
        }
    })
}

#[cfg(not(target_os = "linux"))]
pub fn prepare_webview_runtime() {}

#[cfg(not(target_os = "linux"))]
pub fn prepare_webview_window<R: tauri::Runtime>(
    _window: &tauri::WebviewWindow<R>,
) -> tauri::Result<()> {
    Ok(())
}
