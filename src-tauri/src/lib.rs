mod agent;
mod app;
mod platform;
mod remote_fs;
mod ssh;
mod terminal;

pub fn run() {
    tauri::Builder::default()
        .setup(|app| {
            platform::prepare_webview_runtime();

            if let Some(window_config) = app.config().app.windows.first() {
                let window =
                    tauri::WebviewWindowBuilder::from_config(app, window_config)?.build()?;
                platform::prepare_webview_window(&window)?;

                #[cfg(dev)]
                if let Some(dev_url) = app.config().build.dev_url.clone() {
                    window.navigate(dev_url)?;
                }
            }

            Ok(())
        })
        .manage(app::state::AppState::default())
        .invoke_handler(tauri::generate_handler![
            app::commands::app_info,
            app::commands::list_ssh_hosts,
            app::commands::start_connect_host,
            app::commands::run_connect_host,
            app::commands::cancel_connect_host,
            app::commands::connect_host,
            app::commands::disconnect_host,
            app::commands::detect_remote_codex,
            app::commands::start_agent_session,
            app::commands::drain_agent_output,
            app::commands::write_agent_session,
            app::commands::stop_agent_session,
            app::commands::list_dir,
            app::commands::create_file,
            app::commands::create_dir,
            app::commands::rename_entry,
            app::commands::delete_entry,
            app::commands::download_entry,
            app::commands::start_download_entry,
            app::commands::get_download_task,
            app::commands::cancel_download_task,
            app::commands::dismiss_download_task,
            app::local_open::open_download_folder,
            app::commands::start_delete_entry,
            app::commands::confirm_delete_task,
            app::commands::get_delete_task,
            app::commands::cancel_delete_task,
            app::commands::dismiss_delete_task,
            app::commands::open_file,
            app::commands::read_file_window,
            app::commands::read_remote_byte_range,
            app::commands::read_remote_snapshot,
            app::commands::read_workbook_preview,
            app::commands::read_npy_preview,
            app::commands::read_torch_preview,
            app::commands::read_torch_tensor_preview,
            app::commands::stat_path,
            app::commands::save_file,
            app::commands::start_terminal,
            app::commands::get_terminal,
            app::commands::drain_terminal_output,
            app::commands::write_terminal,
            app::commands::resize_terminal,
            app::commands::stop_terminal,
        ])
        .run(tauri::generate_context!())
        .expect("failed to run vcode");
}
