use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
#[allow(dead_code)]
pub struct RemotePath {
    pub raw: String,
}

#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum RemoteFileKind {
    File,
    Directory,
    Symlink,
    Other,
}

#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RemoteMetadata {
    pub kind: RemoteFileKind,
    pub size: u64,
    pub mtime_ms: Option<i64>,
    pub permissions: Option<u32>,
    pub uid: Option<u32>,
    pub gid: Option<u32>,
}

#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SaveConflictDetails {
    pub expected_metadata: RemoteMetadata,
    pub current_metadata: RemoteMetadata,
}

#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RemoteEntry {
    pub path: String,
    pub name: String,
    pub metadata: RemoteMetadata,
}

#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DownloadEntryResult {
    pub path: String,
    pub local_path: String,
    pub files: u64,
    pub directories: u64,
    pub symlinks_skipped: u64,
    pub bytes: u64,
}

#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
#[allow(dead_code)]
pub enum TextEncoding {
    Utf8,
    Utf8Bom,
    Other { label: String },
}

#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
#[allow(dead_code)]
pub enum LineEnding {
    Lf,
    Crlf,
    Cr,
    Mixed,
}

#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct OpenFileResult {
    pub path: String,
    pub text: String,
    pub metadata: RemoteMetadata,
    pub encoding: TextEncoding,
    pub line_ending: LineEnding,
}

#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
#[allow(dead_code)]
pub enum FileWindowAnchor {
    Head,
    Tail,
    Offset,
}

#[derive(Debug, Clone, Copy, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum RemoteIoPriority {
    Interactive,
    Background,
}

#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
#[allow(dead_code)]
pub struct FileWindowRequest {
    pub path: RemotePath,
    pub anchor: FileWindowAnchor,
    pub offset: Option<u64>,
    pub max_bytes: u64,
}

#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RemoteSnapshotRequest {
    pub path: RemotePath,
    pub expected_size: u64,
    pub expected_mtime_ms: Option<i64>,
    pub max_bytes: u64,
}

#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RemoteByteRangeRequest {
    pub path: RemotePath,
    pub offset: u64,
    pub max_bytes: u64,
    pub expected_size: u64,
    pub expected_mtime_ms: Option<i64>,
    pub max_file_bytes: u64,
}

#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RemoteWorkbookPreviewRequest {
    pub path: RemotePath,
    pub expected_size: u64,
    pub expected_mtime_ms: Option<i64>,
    pub max_bytes: u64,
    pub sheet_index: usize,
    pub start_row: usize,
    pub max_rows: usize,
    pub max_columns: usize,
}

#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RemoteWorkbookPreviewResult {
    pub sheet_names: Vec<String>,
    pub sheet_index: usize,
    pub sheet_name: String,
    pub columns: Vec<String>,
    pub rows: Vec<Vec<String>>,
    pub start_row: usize,
    pub next_row: usize,
    pub total_rows: usize,
    pub total_columns: usize,
    pub has_next: bool,
    pub truncated: bool,
}

#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RemoteNpyPreviewRequest {
    pub path: RemotePath,
    pub expected_size: u64,
    pub expected_mtime_ms: Option<i64>,
    pub max_file_bytes: u64,
    pub row_axis: usize,
    pub column_axis: Option<usize>,
    pub fixed_indices: Vec<u64>,
    pub start_row: u64,
    pub max_rows: usize,
    pub max_columns: usize,
}

#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RemoteNpyPreviewResult {
    pub dtype: String,
    pub shape: Vec<u64>,
    pub fortran_order: bool,
    pub data_offset: u64,
    pub row_axis: usize,
    pub column_axis: Option<usize>,
    pub fixed_indices: Vec<u64>,
    pub columns: Vec<String>,
    pub rows: Vec<Vec<String>>,
    pub start_row: u64,
    pub next_row: u64,
    pub total_rows: u64,
    pub total_columns: u64,
    pub has_next: bool,
    pub truncated: bool,
}

#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RemoteTorchPreviewRequest {
    pub path: RemotePath,
    pub expected_size: u64,
    pub expected_mtime_ms: Option<i64>,
    pub max_file_bytes: u64,
}

#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RemoteTorchValueNode {
    pub id: u32,
    pub parent_id: Option<u32>,
    pub key: String,
    pub kind: String,
    pub type_name: String,
    pub summary: String,
    pub child_count: u64,
    pub dtype: Option<String>,
    pub shape: Vec<u64>,
    pub stride: Vec<u64>,
    pub storage_key: Option<String>,
    pub storage_size: Option<u64>,
    pub storage_offset: Option<u64>,
    pub numel: Option<u64>,
}

#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RemoteTorchTensorPreviewRequest {
    pub path: RemotePath,
    pub expected_size: u64,
    pub expected_mtime_ms: Option<i64>,
    pub node_id: u32,
    pub row_axis: usize,
    pub column_axis: Option<usize>,
    pub fixed_indices: Vec<u64>,
    pub start_row: u64,
    pub max_rows: usize,
    pub max_columns: usize,
}

#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RemoteTorchTensorPreviewResult {
    pub node_id: u32,
    pub dtype: String,
    pub shape: Vec<u64>,
    pub row_axis: usize,
    pub column_axis: Option<usize>,
    pub fixed_indices: Vec<u64>,
    pub columns: Vec<String>,
    pub rows: Vec<Vec<String>>,
    pub start_row: u64,
    pub next_row: u64,
    pub total_rows: u64,
    pub total_columns: u64,
    pub has_next: bool,
    pub truncated: bool,
}

#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RemoteTorchPreviewResult {
    pub format: String,
    pub file_size: u64,
    pub archive_root: Option<String>,
    pub storage_count: u64,
    pub storage_bytes: u64,
    pub has_data_pickle: bool,
    pub value_nodes: Vec<RemoteTorchValueNode>,
    pub value_truncated: bool,
    pub value_error: Option<String>,
    pub truncated: bool,
    pub message: String,
}

#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
#[allow(dead_code)]
pub enum FileWindowEncoding {
    Utf8,
    Utf8Lossy,
}

#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FileWindowResult {
    pub path: String,
    pub text: String,
    pub metadata: RemoteMetadata,
    pub start_offset: u64,
    pub end_offset: u64,
    pub encoding: FileWindowEncoding,
    pub has_previous: bool,
    pub has_next: bool,
}

#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
#[allow(dead_code)]
pub enum ConflictPolicy {
    Stop,
    Overwrite,
}

#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
#[allow(dead_code)]
pub struct SaveRequest {
    pub path: RemotePath,
    pub text: String,
    pub expected_metadata: RemoteMetadata,
    pub encoding: TextEncoding,
    pub line_ending: LineEnding,
    pub conflict_policy: ConflictPolicy,
}

#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
#[allow(dead_code)]
pub struct SaveResult {
    pub metadata: RemoteMetadata,
}
