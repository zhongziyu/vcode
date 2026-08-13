use serde::Serialize;
use tauri::{
    ipc::{Channel, Response},
    AppHandle, Emitter, Manager, State,
};

use crate::agent::discovery::RemoteCodexDetection;
use crate::agent::process::{write_agent_input, AgentProcess};
use crate::agent::types::{AgentOutput, AgentOutputDrain, AgentSnapshot, AgentStarted};
use crate::app::connection_manager::ActiveConnectionError;
use crate::app::errors::CommandError;
use crate::app::state::AppState;
use crate::remote_fs::delete_task::{DeleteTaskCancelToken, DeleteTaskPhase, DeleteTaskSnapshot};
use crate::remote_fs::download_task::{DownloadTaskCancelToken, DownloadTaskSnapshot};
use crate::remote_fs::types::{
    DownloadEntryResult, FileWindowRequest, FileWindowResult, OpenFileResult,
    RemoteByteRangeRequest, RemoteEntry, RemoteIoPriority, RemoteMetadata, RemoteNpyPreviewRequest,
    RemoteNpyPreviewResult, RemoteSnapshotRequest, RemoteTorchPreviewRequest,
    RemoteTorchPreviewResult, RemoteTorchTensorPreviewRequest, RemoteTorchTensorPreviewResult,
    RemoteWorkbookPreviewRequest, RemoteWorkbookPreviewResult, SaveRequest, SaveResult,
};
use crate::ssh::config::{read_ssh_hosts, SshHost};
use crate::ssh::session::connect_sftp;
use crate::terminal::process::{write_terminal_input, TerminalProcess};
use crate::terminal::types::{
    TerminalOutput, TerminalOutputDrain, TerminalSize, TerminalSnapshot, TerminalStarted,
};

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AppInfo {
    pub name: &'static str,
    pub version: &'static str,
}

#[tauri::command]
pub fn app_info() -> AppInfo {
    AppInfo {
        name: "vcode",
        version: env!("CARGO_PKG_VERSION"),
    }
}

#[tauri::command]
pub fn list_ssh_hosts() -> Result<Vec<SshHost>, CommandError> {
    read_ssh_hosts().map_err(CommandError::from)
}

#[tauri::command]
pub async fn start_connect_host(
    host_alias: String,
    state: State<'_, AppState>,
) -> Result<ConnectAttemptResult, CommandError> {
    let attempt_id = uuid::Uuid::new_v4().to_string();

    state
        .create_connect_attempt(attempt_id.clone(), host_alias)
        .await
        .map_err(active_connection_error)?;
    Ok(ConnectAttemptResult { attempt_id })
}

#[tauri::command]
pub async fn run_connect_host(
    attempt_id: String,
    state: State<'_, AppState>,
    app: AppHandle,
) -> Result<ConnectAttemptFinished, CommandError> {
    let Some(host_alias) = state.connect_attempt_host(&attempt_id).await else {
        return Ok(ConnectAttemptFinished::canceled(attempt_id, String::new()));
    };

    let task_attempt_id = attempt_id.clone();
    let task_host_alias = host_alias.clone();
    let app_handle = app.clone();
    let (start_tx, start_rx) = tokio::sync::oneshot::channel::<()>();
    let (result_tx, result_rx) = tokio::sync::oneshot::channel::<ConnectAttemptFinished>();
    let handle = tauri::async_runtime::spawn(async move {
        if start_rx.await.is_err() {
            return;
        }

        let payload = match connect_sftp(&task_host_alias).await {
            Ok(sftp) => {
                let state = app_handle.state::<AppState>();
                if !state.complete_connect_attempt(&task_attempt_id, sftp).await {
                    return;
                }

                ConnectAttemptFinished {
                    attempt_id: task_attempt_id.clone(),
                    host_alias: task_host_alias.clone(),
                    status: ConnectAttemptStatus::Connected,
                    connection_id: Some(task_attempt_id.clone()),
                    root_path: Some(".".to_string()),
                    error: None,
                }
            }
            Err(error) => {
                let state = app_handle.state::<AppState>();
                if !state.fail_connect_attempt(&task_attempt_id).await {
                    return;
                }

                ConnectAttemptFinished {
                    attempt_id: task_attempt_id.clone(),
                    host_alias: task_host_alias.clone(),
                    status: ConnectAttemptStatus::Failed,
                    connection_id: None,
                    root_path: None,
                    error: Some(error.to_string()),
                }
            }
        };

        let _ = result_tx.send(payload);
    });

    if state.start_connect_attempt(&attempt_id, handle).await {
        let _ = start_tx.send(());
        Ok(result_rx
            .await
            .unwrap_or_else(|_| ConnectAttemptFinished::canceled(attempt_id, host_alias)))
    } else {
        Ok(ConnectAttemptFinished::canceled(attempt_id, host_alias))
    }
}

#[tauri::command]
pub async fn cancel_connect_host(
    attempt_id: String,
    state: State<'_, AppState>,
) -> Result<bool, CommandError> {
    Ok(state.cancel_connect_attempt(&attempt_id).await)
}

#[tauri::command]
pub async fn connect_host(
    host_alias: String,
    state: State<'_, AppState>,
) -> Result<ConnectResult, CommandError> {
    let connection_id = uuid::Uuid::new_v4().to_string();
    state
        .begin_connection(connection_id.clone(), host_alias.clone())
        .await
        .map_err(active_connection_error)?;

    let sftp = match connect_sftp(&host_alias).await {
        Ok(sftp) => sftp,
        Err(error) => {
            state.cancel_connection(&connection_id).await;
            return Err(error);
        }
    };

    if !state.finish_connection(&connection_id, sftp).await {
        return Err(CommandError::RemoteFs {
            message: "Connection attempt is no longer active".to_string(),
        });
    }

    Ok(ConnectResult {
        connection_id,
        host_alias,
        root_path: ".".to_string(),
    })
}

#[tauri::command]
pub async fn disconnect_host(
    connection_id: String,
    state: State<'_, AppState>,
) -> Result<bool, CommandError> {
    Ok(state.remove_connection(&connection_id).await)
}

#[tauri::command]
pub async fn detect_remote_codex(
    connection_id: String,
    state: State<'_, AppState>,
) -> Result<RemoteCodexDetection, CommandError> {
    let host_alias = state
        .connection_host_alias(&connection_id)
        .await
        .ok_or_else(|| CommandError::MissingConnection(connection_id.clone()))?;

    let detection = crate::agent::discovery::detect_remote_codex(host_alias).await;
    if !state.connection_is_open(&connection_id).await {
        return Err(CommandError::MissingConnection(connection_id));
    }

    Ok(detection)
}

#[tauri::command]
pub async fn start_agent_session(
    connection_id: String,
    cwd: String,
    output_channel: Channel<AgentOutput>,
    state: State<'_, AppState>,
    app: AppHandle,
) -> Result<AgentStarted, CommandError> {
    let agent_id = uuid::Uuid::new_v4().to_string();
    let (_, host_alias) = state
        .register_agent(agent_id.clone(), connection_id.clone(), cwd.clone())
        .await
        .ok_or_else(|| CommandError::MissingConnection(connection_id.clone()))?;
    let process = match AgentProcess::spawn_remote_codex(
        agent_id.clone(),
        host_alias,
        cwd,
        app,
        output_channel,
    ) {
        Ok(process) => process,
        Err(message) => {
            state.fail_agent(&agent_id, message.clone()).await;
            return Err(CommandError::RemoteFs { message });
        }
    };

    let snapshot = state
        .attach_agent_process(&agent_id, &connection_id, process)
        .await
        .ok_or_else(|| missing_agent(agent_id.clone()))?;

    Ok(AgentStarted { agent_id, snapshot })
}

#[tauri::command]
pub async fn drain_agent_output(
    agent_id: String,
    after_serial: u64,
    state: State<'_, AppState>,
) -> Result<AgentOutputDrain, CommandError> {
    state
        .agent_output_after(&agent_id, after_serial)
        .await
        .ok_or_else(|| missing_agent(agent_id))
}

#[tauri::command]
pub async fn write_agent_session(
    agent_id: String,
    data: String,
    state: State<'_, AppState>,
) -> Result<bool, CommandError> {
    const MAX_AGENT_INPUT_BYTES: usize = 1024 * 1024;

    let is_active = state
        .agent_is_active(&agent_id)
        .await
        .ok_or_else(|| missing_agent(agent_id.clone()))?;
    if !is_active {
        return Err(CommandError::RemoteFs {
            message: format!("Codex app-server {agent_id} is not running"),
        });
    }
    if data.is_empty() {
        return Err(CommandError::RemoteFs {
            message: "Codex app-server input is empty".to_string(),
        });
    }
    if data.len() > MAX_AGENT_INPUT_BYTES {
        return Err(CommandError::RemoteFs {
            message: "Codex app-server input is too large".to_string(),
        });
    }
    if data.contains('\0') {
        return Err(CommandError::RemoteFs {
            message: "Codex app-server input contains unsupported characters".to_string(),
        });
    }

    let writer = state
        .agent_writer(&agent_id)
        .await
        .ok_or_else(|| missing_agent(agent_id.clone()))?;
    write_agent_input(&writer, &data).map_err(|message| CommandError::RemoteFs { message })?;

    Ok(true)
}

#[tauri::command]
pub async fn stop_agent_session(
    agent_id: String,
    state: State<'_, AppState>,
) -> Result<AgentSnapshot, CommandError> {
    state
        .stop_agent(&agent_id)
        .await
        .ok_or_else(|| missing_agent(agent_id))?
        .map_err(|message| CommandError::RemoteFs { message })
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ConnectResult {
    pub connection_id: String,
    pub host_alias: String,
    pub root_path: String,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ConnectAttemptResult {
    pub attempt_id: String,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DeleteTaskStarted {
    pub task_id: String,
    pub snapshot: DeleteTaskSnapshot,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DownloadTaskStarted {
    pub task_id: String,
    pub snapshot: DownloadTaskSnapshot,
}

#[derive(Debug, Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub enum ConnectAttemptStatus {
    Connected,
    Failed,
    Canceled,
}

#[derive(Debug, Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct ConnectAttemptFinished {
    pub attempt_id: String,
    pub host_alias: String,
    pub status: ConnectAttemptStatus,
    pub connection_id: Option<String>,
    pub root_path: Option<String>,
    pub error: Option<String>,
}

impl ConnectAttemptFinished {
    fn canceled(attempt_id: String, host_alias: String) -> Self {
        Self {
            attempt_id,
            host_alias,
            status: ConnectAttemptStatus::Canceled,
            connection_id: None,
            root_path: None,
            error: None,
        }
    }
}

#[tauri::command]
pub async fn list_dir(
    connection_id: String,
    path: String,
    state: State<'_, AppState>,
) -> Result<Vec<RemoteEntry>, CommandError> {
    let connection = state
        .sftp_guard(&connection_id)
        .await
        .ok_or_else(|| CommandError::MissingConnection(connection_id.clone()))?;
    let sftp = connection.resource();

    let result = crate::remote_fs::russh_backend::list_dir(&sftp, &path).await;
    drop(sftp);
    drop(connection);
    result
}

#[tauri::command]
pub async fn create_file(
    connection_id: String,
    parent: String,
    name: String,
    state: State<'_, AppState>,
) -> Result<RemoteEntry, CommandError> {
    let connection = state
        .sftp_guard(&connection_id)
        .await
        .ok_or_else(|| CommandError::MissingConnection(connection_id.clone()))?;
    let sftp = connection.resource();

    let result = crate::remote_fs::russh_backend::create_file(&sftp, &parent, &name).await;
    drop(sftp);
    drop(connection);
    result
}

#[tauri::command]
pub async fn create_dir(
    connection_id: String,
    parent: String,
    name: String,
    state: State<'_, AppState>,
) -> Result<RemoteEntry, CommandError> {
    let connection = state
        .sftp_guard(&connection_id)
        .await
        .ok_or_else(|| CommandError::MissingConnection(connection_id.clone()))?;
    let sftp = connection.resource();

    let result = crate::remote_fs::russh_backend::create_dir(&sftp, &parent, &name).await;
    drop(sftp);
    drop(connection);
    result
}

#[tauri::command]
pub async fn rename_entry(
    connection_id: String,
    path: String,
    new_name: String,
    state: State<'_, AppState>,
) -> Result<RemoteEntry, CommandError> {
    let connection = state
        .sftp_guard(&connection_id)
        .await
        .ok_or_else(|| CommandError::MissingConnection(connection_id.clone()))?;
    let sftp = connection.resource();

    let result = crate::remote_fs::russh_backend::rename_entry(&sftp, &path, &new_name).await;
    drop(sftp);
    drop(connection);
    result
}

#[tauri::command]
pub async fn delete_entry(
    connection_id: String,
    path: String,
    state: State<'_, AppState>,
) -> Result<RemoteEntry, CommandError> {
    let connection = state
        .sftp_guard(&connection_id)
        .await
        .ok_or_else(|| CommandError::MissingConnection(connection_id.clone()))?;
    let sftp = connection.resource();

    let result = crate::remote_fs::russh_backend::delete_entry(&sftp, &path).await;
    drop(sftp);
    drop(connection);
    result
}

#[tauri::command]
pub async fn download_entry(
    connection_id: String,
    path: String,
    state: State<'_, AppState>,
) -> Result<DownloadEntryResult, CommandError> {
    let connection = state
        .sftp_guard(&connection_id)
        .await
        .ok_or_else(|| CommandError::MissingConnection(connection_id.clone()))?;
    let sftp = connection.resource();
    let host_alias = connection.host_alias().to_string();

    let result = crate::remote_fs::russh_backend::download_entry(&sftp, &path, &host_alias).await;
    drop(sftp);
    drop(connection);
    result
}

#[tauri::command]
pub async fn start_download_entry(
    connection_id: String,
    path: String,
    state: State<'_, AppState>,
    app: AppHandle,
) -> Result<DownloadTaskStarted, CommandError> {
    let task_id = uuid::Uuid::new_v4().to_string();
    let cancel_token = DownloadTaskCancelToken::new();
    let snapshot = DownloadTaskSnapshot::new(task_id.clone(), connection_id.clone(), path.clone());

    let (connection, host_alias) = state
        .register_download_task(snapshot.clone(), cancel_token.clone())
        .await
        .ok_or_else(|| CommandError::MissingConnection(connection_id.clone()))?;
    let sftp = connection.resource();

    let snapshot_tx = spawn_download_task_snapshot_updater(app);
    let task_sftp = sftp;
    let task_id_for_run = task_id.clone();
    let connection_id_for_run = connection_id.clone();
    let path_for_run = path.clone();
    let remote_io = state.remote_io_budget();
    let handle = tauri::async_runtime::spawn(async move {
        let _bulk_permit = remote_io.acquire_bulk().await;
        crate::remote_fs::russh_backend::run_download_task(
            &task_sftp,
            task_id_for_run,
            connection_id_for_run,
            path_for_run,
            host_alias,
            cancel_token,
            |snapshot| {
                let _ = snapshot_tx.send(snapshot);
            },
        )
        .await;
    });

    if !state.start_download_task(&task_id, handle).await {
        return Err(CommandError::RemoteFs {
            message: format!("download task {task_id} could not be started"),
        });
    }

    drop(connection);

    Ok(DownloadTaskStarted { task_id, snapshot })
}

#[tauri::command]
pub async fn get_download_task(
    task_id: String,
    state: State<'_, AppState>,
) -> Result<DownloadTaskSnapshot, CommandError> {
    state
        .download_task_snapshot(&task_id)
        .await
        .ok_or_else(|| missing_download_task(task_id))
}

#[tauri::command]
pub async fn cancel_download_task(
    task_id: String,
    state: State<'_, AppState>,
    app: AppHandle,
) -> Result<DownloadTaskSnapshot, CommandError> {
    let snapshot = state
        .cancel_download_task(&task_id)
        .await
        .ok_or_else(|| missing_download_task(task_id))?;
    let _ = app.emit("download_task_progress", snapshot.clone());
    Ok(snapshot)
}

#[tauri::command]
pub async fn dismiss_download_task(
    task_id: String,
    state: State<'_, AppState>,
) -> Result<bool, CommandError> {
    Ok(state.dismiss_download_task(&task_id).await)
}

#[tauri::command]
pub async fn start_delete_entry(
    connection_id: String,
    path: String,
    state: State<'_, AppState>,
    app: AppHandle,
) -> Result<DeleteTaskStarted, CommandError> {
    let task_id = uuid::Uuid::new_v4().to_string();
    let cancel_token = DeleteTaskCancelToken::new();
    let snapshot = DeleteTaskSnapshot::new(task_id.clone(), connection_id.clone(), path.clone());

    let connection = state
        .register_delete_task(snapshot.clone(), cancel_token.clone())
        .await
        .ok_or_else(|| CommandError::MissingConnection(connection_id.clone()))?;
    let sftp = connection.resource();

    let snapshot_tx = spawn_delete_task_snapshot_updater(app.clone());

    let task_sftp = sftp;
    let task_id_for_run = task_id.clone();
    let connection_id_for_run = connection_id.clone();
    let path_for_run = path.clone();
    let remote_io = state.remote_io_budget();
    let handle = tauri::async_runtime::spawn(async move {
        let _bulk_permit = remote_io.acquire_bulk().await;
        crate::remote_fs::russh_backend::run_delete_task_scan(
            &task_sftp,
            task_id_for_run,
            connection_id_for_run,
            path_for_run,
            cancel_token,
            |snapshot| {
                let _ = snapshot_tx.send(snapshot);
            },
        )
        .await;
    });

    if !state.start_delete_task(&task_id, handle).await {
        return Err(CommandError::RemoteFs {
            message: format!("delete task {task_id} could not be started"),
        });
    }

    drop(connection);

    Ok(DeleteTaskStarted { task_id, snapshot })
}

#[tauri::command]
pub async fn confirm_delete_task(
    task_id: String,
    state: State<'_, AppState>,
    app: AppHandle,
) -> Result<DeleteTaskSnapshot, CommandError> {
    let current = state
        .delete_task_snapshot(&task_id)
        .await
        .ok_or_else(|| missing_delete_task(task_id.clone()))?;

    if current.phase != DeleteTaskPhase::ReadyToDelete || current.cancel_requested {
        return Err(CommandError::RemoteFs {
            message: format!("Delete task {task_id} is not ready to delete"),
        });
    }

    let connection = state
        .sftp_guard(&current.connection_id)
        .await
        .ok_or_else(|| CommandError::MissingConnection(current.connection_id.clone()))?;
    let sftp = connection.resource();
    let (snapshot, cancel_token) = state
        .begin_delete_task_execution(&task_id)
        .await
        .ok_or_else(|| CommandError::RemoteFs {
            message: format!("Delete task {task_id} is not ready to delete"),
        })?;
    let _ = app.emit("delete_task_progress", snapshot.clone());

    let snapshot_tx = spawn_delete_task_snapshot_updater(app);
    let task_id_for_handle = task_id.clone();
    let remote_io = state.remote_io_budget();
    let handle = tauri::async_runtime::spawn(async move {
        let _bulk_permit = remote_io.acquire_bulk().await;
        crate::remote_fs::russh_backend::run_delete_task_execution(
            &sftp,
            snapshot,
            cancel_token,
            |snapshot| {
                let _ = snapshot_tx.send(snapshot);
            },
        )
        .await;
    });

    if !state
        .replace_delete_task_handle(&task_id_for_handle, handle)
        .await
    {
        drop(connection);
        return Err(missing_delete_task(task_id_for_handle));
    }

    let result = state
        .delete_task_snapshot(&task_id)
        .await
        .ok_or_else(|| missing_delete_task(task_id));
    drop(connection);
    result
}

#[tauri::command]
pub async fn get_delete_task(
    task_id: String,
    state: State<'_, AppState>,
) -> Result<DeleteTaskSnapshot, CommandError> {
    state
        .delete_task_snapshot(&task_id)
        .await
        .ok_or_else(|| missing_delete_task(task_id))
}

#[tauri::command]
pub async fn cancel_delete_task(
    task_id: String,
    state: State<'_, AppState>,
    app: AppHandle,
) -> Result<DeleteTaskSnapshot, CommandError> {
    let snapshot = state
        .cancel_delete_task(&task_id)
        .await
        .ok_or_else(|| missing_delete_task(task_id))?;
    let _ = app.emit("delete_task_progress", snapshot.clone());
    Ok(snapshot)
}

#[tauri::command]
pub async fn dismiss_delete_task(
    task_id: String,
    state: State<'_, AppState>,
) -> Result<bool, CommandError> {
    Ok(state.dismiss_delete_task(&task_id).await)
}

#[tauri::command]
pub async fn open_file(
    connection_id: String,
    path: String,
    state: State<'_, AppState>,
) -> Result<OpenFileResult, CommandError> {
    let connection = state
        .sftp_guard(&connection_id)
        .await
        .ok_or_else(|| CommandError::MissingConnection(connection_id.clone()))?;
    let sftp = connection.resource();

    let result = crate::remote_fs::russh_backend::open_file(&sftp, &path).await;
    drop(sftp);
    drop(connection);
    result
}

#[tauri::command]
pub async fn read_file_window(
    connection_id: String,
    request: FileWindowRequest,
    priority: Option<RemoteIoPriority>,
    state: State<'_, AppState>,
) -> Result<FileWindowResult, CommandError> {
    let _bulk_permit = if priority == Some(RemoteIoPriority::Background) {
        Some(state.acquire_bulk_io().await)
    } else {
        None
    };
    let connection = state
        .sftp_guard(&connection_id)
        .await
        .ok_or_else(|| CommandError::MissingConnection(connection_id.clone()))?;
    let sftp = connection.resource();

    let result = crate::remote_fs::russh_backend::read_file_window(&sftp, request).await;
    drop(sftp);
    drop(connection);
    result
}

#[tauri::command]
pub async fn read_remote_snapshot(
    connection_id: String,
    request: RemoteSnapshotRequest,
    state: State<'_, AppState>,
) -> Result<Response, CommandError> {
    let _bulk_permit = state.acquire_bulk_io().await;
    let connection = state
        .sftp_guard(&connection_id)
        .await
        .ok_or_else(|| CommandError::MissingConnection(connection_id.clone()))?;
    let sftp = connection.resource();

    let result = crate::remote_fs::russh_backend::read_remote_snapshot(&sftp, request)
        .await
        .map(Response::new);
    drop(sftp);
    drop(connection);
    result
}

#[tauri::command]
pub async fn read_remote_byte_range(
    connection_id: String,
    request: RemoteByteRangeRequest,
    state: State<'_, AppState>,
) -> Result<Response, CommandError> {
    let _bulk_permit = state.acquire_bulk_io().await;
    let connection = state
        .sftp_guard(&connection_id)
        .await
        .ok_or_else(|| CommandError::MissingConnection(connection_id.clone()))?;
    let sftp = connection.resource();

    let result = crate::remote_fs::russh_backend::read_remote_byte_range(&sftp, request)
        .await
        .map(Response::new);
    drop(sftp);
    drop(connection);
    result
}

#[tauri::command]
pub async fn read_workbook_preview(
    connection_id: String,
    request: RemoteWorkbookPreviewRequest,
    state: State<'_, AppState>,
) -> Result<RemoteWorkbookPreviewResult, CommandError> {
    let extension = request
        .path
        .raw
        .rsplit('.')
        .next()
        .unwrap_or_default()
        .to_ascii_lowercase();
    if !matches!(extension.as_str(), "xls" | "xlsx") {
        return Err(CommandError::RemoteFs {
            message: "Only .xls and .xlsx workbook previews are enabled".to_string(),
        });
    }

    let snapshot_request = RemoteSnapshotRequest {
        path: request.path.clone(),
        expected_size: request.expected_size,
        expected_mtime_ms: request.expected_mtime_ms,
        max_bytes: request.max_bytes,
    };
    let _bulk_permit = state.acquire_bulk_io().await;
    let connection = state
        .sftp_guard(&connection_id)
        .await
        .ok_or_else(|| CommandError::MissingConnection(connection_id.clone()))?;
    let sftp = connection.resource();
    let bytes =
        crate::remote_fs::russh_backend::read_remote_snapshot(&sftp, snapshot_request).await?;
    drop(sftp);
    drop(connection);
    drop(_bulk_permit);

    tauri::async_runtime::spawn_blocking(move || {
        crate::remote_fs::workbook_ops::parse_workbook_preview(bytes, request, &extension)
    })
    .await
    .map_err(|error| CommandError::RemoteFs {
        message: format!("Workbook preview worker failed: {error}"),
    })?
}

#[tauri::command]
pub async fn read_npy_preview(
    connection_id: String,
    request: RemoteNpyPreviewRequest,
    state: State<'_, AppState>,
) -> Result<RemoteNpyPreviewResult, CommandError> {
    if !request.path.raw.to_ascii_lowercase().ends_with(".npy") {
        return Err(CommandError::RemoteFs {
            message: "Only .npy array previews are enabled".to_string(),
        });
    }

    let _bulk_permit = state.acquire_bulk_io().await;
    let connection = state
        .sftp_guard(&connection_id)
        .await
        .ok_or_else(|| CommandError::MissingConnection(connection_id.clone()))?;
    let sftp = connection.resource();
    let result = crate::remote_fs::npy_ops::read_npy_preview(&sftp, request).await;
    drop(sftp);
    drop(connection);
    result
}

#[tauri::command]
pub async fn read_torch_preview(
    connection_id: String,
    request: RemoteTorchPreviewRequest,
    state: State<'_, AppState>,
) -> Result<RemoteTorchPreviewResult, CommandError> {
    let _bulk_permit = state.acquire_bulk_io().await;
    let connection = state
        .sftp_guard(&connection_id)
        .await
        .ok_or_else(|| CommandError::MissingConnection(connection_id.clone()))?;
    let sftp = connection.resource();
    let load = crate::remote_fs::torch_ops::read_torch_preview(&sftp, request.clone()).await?;
    if let Some(snapshot) = load.snapshot {
        state
            .cache_torch_preview_snapshot(
                &connection_id,
                &request.path.raw,
                request.expected_size,
                request.expected_mtime_ms,
                snapshot,
            )
            .await;
    }
    drop(sftp);
    drop(connection);
    Ok(load.result)
}

#[tauri::command]
pub async fn read_torch_tensor_preview(
    connection_id: String,
    request: RemoteTorchTensorPreviewRequest,
    state: State<'_, AppState>,
) -> Result<RemoteTorchTensorPreviewResult, CommandError> {
    let _bulk_permit = state.acquire_bulk_io().await;
    let connection = state
        .sftp_guard(&connection_id)
        .await
        .ok_or_else(|| CommandError::MissingConnection(connection_id.clone()))?;
    let sftp = connection.resource();
    let cached = state
        .torch_preview_snapshot(
            &connection_id,
            &request.path.raw,
            request.expected_size,
            request.expected_mtime_ms,
        )
        .await;
    let mut prepared = None;
    let snapshot = if let Some(snapshot) = cached.as_deref() {
        snapshot
    } else {
        let preview_request = RemoteTorchPreviewRequest {
            path: request.path.clone(),
            expected_size: request.expected_size,
            expected_mtime_ms: request.expected_mtime_ms,
            max_file_bytes: crate::remote_fs::torch_ops::MAX_TORCH_FILE_BYTES,
        };
        let load = crate::remote_fs::torch_ops::read_torch_preview(&sftp, preview_request).await?;
        prepared = load.snapshot;
        prepared.as_ref().ok_or_else(|| CommandError::RemoteFs {
            message: "PyTorch preview failed: checkpoint tensor metadata is unavailable"
                .to_string(),
        })?
    };
    let result =
        crate::remote_fs::torch_ops::read_torch_tensor_preview(&sftp, request.clone(), snapshot)
            .await;
    if result.is_ok() {
        if let Some(snapshot) = prepared {
            state
                .cache_torch_preview_snapshot(
                    &connection_id,
                    &request.path.raw,
                    request.expected_size,
                    request.expected_mtime_ms,
                    snapshot,
                )
                .await;
        }
    }
    drop(sftp);
    drop(connection);
    result
}

#[tauri::command]
pub async fn stat_path(
    connection_id: String,
    path: String,
    state: State<'_, AppState>,
) -> Result<RemoteMetadata, CommandError> {
    let connection = state
        .sftp_guard(&connection_id)
        .await
        .ok_or_else(|| CommandError::MissingConnection(connection_id.clone()))?;
    let sftp = connection.resource();

    let result = crate::remote_fs::russh_backend::stat_path(&sftp, &path).await;
    drop(sftp);
    drop(connection);
    result
}

#[tauri::command]
pub async fn save_file(
    connection_id: String,
    request: SaveRequest,
    state: State<'_, AppState>,
) -> Result<SaveResult, CommandError> {
    let connection = state
        .sftp_guard(&connection_id)
        .await
        .ok_or_else(|| CommandError::MissingConnection(connection_id.clone()))?;
    let sftp = connection.resource();

    let result = crate::remote_fs::russh_backend::save_file(&sftp, request).await;
    drop(sftp);
    drop(connection);
    result
}

#[tauri::command]
pub async fn start_terminal(
    connection_id: String,
    cwd: String,
    cols: u16,
    rows: u16,
    output_channel: Channel<TerminalOutput>,
    state: State<'_, AppState>,
    app: AppHandle,
) -> Result<TerminalStarted, CommandError> {
    let terminal_id = uuid::Uuid::new_v4().to_string();
    let size = TerminalSize::clamped(cols, rows);

    let (_, host_alias) = state
        .register_terminal(terminal_id.clone(), connection_id.clone(), size)
        .await
        .ok_or_else(|| CommandError::MissingConnection(connection_id.clone()))?;
    let process = match TerminalProcess::spawn_ssh(
        terminal_id.clone(),
        host_alias,
        cwd,
        size,
        app,
        output_channel,
    ) {
        Ok(process) => process,
        Err(message) => {
            state.finish_terminal(&terminal_id, message.clone()).await;
            return Err(CommandError::RemoteFs { message });
        }
    };

    let snapshot = state
        .attach_terminal_process(&terminal_id, &connection_id, process)
        .await
        .ok_or_else(|| missing_terminal(terminal_id.clone()))?;

    Ok(TerminalStarted {
        terminal_id,
        snapshot,
    })
}

#[tauri::command]
pub async fn get_terminal(
    terminal_id: String,
    state: State<'_, AppState>,
) -> Result<TerminalSnapshot, CommandError> {
    state
        .terminal_snapshot(&terminal_id)
        .await
        .ok_or_else(|| missing_terminal(terminal_id))
}

#[tauri::command]
pub async fn drain_terminal_output(
    terminal_id: String,
    after_serial: u64,
    state: State<'_, AppState>,
) -> Result<TerminalOutputDrain, CommandError> {
    state
        .terminal_output_after(&terminal_id, after_serial)
        .await
        .ok_or_else(|| missing_terminal(terminal_id))
}

#[tauri::command]
pub async fn write_terminal(
    terminal_id: String,
    data: String,
    state: State<'_, AppState>,
) -> Result<bool, CommandError> {
    const MAX_TERMINAL_INPUT_BYTES: usize = 64 * 1024;

    let is_active = state
        .terminal_is_active(&terminal_id)
        .await
        .ok_or_else(|| missing_terminal(terminal_id.clone()))?;
    if !is_active {
        return Err(CommandError::RemoteFs {
            message: format!("Terminal {terminal_id} is not running"),
        });
    }
    if data.len() > MAX_TERMINAL_INPUT_BYTES {
        return Err(CommandError::RemoteFs {
            message: "Terminal input is too large".to_string(),
        });
    }
    let writer = state
        .terminal_writer(&terminal_id)
        .await
        .ok_or_else(|| missing_terminal(terminal_id.clone()))?;
    write_terminal_input(&writer, &data).map_err(|message| CommandError::RemoteFs { message })?;

    Ok(true)
}

#[tauri::command]
pub async fn resize_terminal(
    terminal_id: String,
    cols: u16,
    rows: u16,
    state: State<'_, AppState>,
) -> Result<TerminalSnapshot, CommandError> {
    state
        .resize_terminal(&terminal_id, TerminalSize::clamped(cols, rows))
        .await
        .ok_or_else(|| missing_terminal(terminal_id))?
        .map_err(|message| CommandError::RemoteFs { message })
}

#[tauri::command]
pub async fn stop_terminal(
    terminal_id: String,
    state: State<'_, AppState>,
) -> Result<TerminalSnapshot, CommandError> {
    state
        .stop_terminal(&terminal_id)
        .await
        .ok_or_else(|| missing_terminal(terminal_id))?
        .map_err(|message| CommandError::RemoteFs { message })
}

fn missing_delete_task(task_id: String) -> CommandError {
    CommandError::RemoteFs {
        message: format!("No delete task for id: {task_id}"),
    }
}

fn active_connection_error(error: ActiveConnectionError) -> CommandError {
    CommandError::RemoteFs {
        message: error.to_string(),
    }
}

fn missing_download_task(task_id: String) -> CommandError {
    CommandError::RemoteFs {
        message: format!("No download task for id: {task_id}"),
    }
}

fn missing_terminal(terminal_id: String) -> CommandError {
    CommandError::RemoteFs {
        message: format!("No terminal for id: {terminal_id}"),
    }
}

fn missing_agent(agent_id: String) -> CommandError {
    CommandError::RemoteFs {
        message: format!("No Codex agent for id: {agent_id}"),
    }
}

fn spawn_delete_task_snapshot_updater(
    app: AppHandle,
) -> tokio::sync::mpsc::UnboundedSender<DeleteTaskSnapshot> {
    let (snapshot_tx, mut snapshot_rx) =
        tokio::sync::mpsc::unbounded_channel::<DeleteTaskSnapshot>();
    tauri::async_runtime::spawn(async move {
        while let Some(snapshot) = snapshot_rx.recv().await {
            let state = app.state::<AppState>();
            state.update_delete_task_snapshot(snapshot.clone()).await;
            let _ = app.emit("delete_task_progress", snapshot);
        }
    });

    snapshot_tx
}

fn spawn_download_task_snapshot_updater(
    app: AppHandle,
) -> tokio::sync::mpsc::UnboundedSender<DownloadTaskSnapshot> {
    let (snapshot_tx, mut snapshot_rx) =
        tokio::sync::mpsc::unbounded_channel::<DownloadTaskSnapshot>();
    tauri::async_runtime::spawn(async move {
        while let Some(snapshot) = snapshot_rx.recv().await {
            let state = app.state::<AppState>();
            state.update_download_task_snapshot(snapshot.clone()).await;
            let _ = app.emit("download_task_progress", snapshot);
        }
    });

    snapshot_tx
}
