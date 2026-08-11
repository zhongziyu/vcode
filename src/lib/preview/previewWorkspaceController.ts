import type {
  RemoteByteRangeRequest,
  RemoteEntry,
  RemoteMetadata,
  RemoteNpyPreviewRequest,
  RemoteNpyPreviewResult,
  RemoteSnapshotRequest,
  RemoteTorchPreviewRequest,
  RemoteTorchPreviewResult,
  RemoteTorchTensorPreviewRequest,
  RemoteTorchTensorPreviewResult,
  RemoteWorkbookPreviewRequest,
  RemoteWorkbookPreviewResult,
} from "../api/api";
import { commandErrorMessage } from "../api/commandError";
import { updateFileSessionMetadata, type FileSession } from "../active-file/fileSession";
import type { FileSessionId } from "../active-file/fileSessionRegistry";
import type { FileWorkspaceController } from "../active-file/fileWorkspaceController";
import { detectImageMimeType } from "./image/imageMime";
import {
  consumeDelimitedText,
  createDelimitedParserState,
} from "./table/delimitedParser";
import { tableDelimiterForEntry } from "../documents/documentRouter";
import type {
  ArrayPreviewRecord,
  ImageMimeType,
  PreviewRecord,
  TableDelimiter,
  TablePreviewRecord,
  TableSource,
  TorchPreviewRecord,
  PreviewWorkspaceState,
} from "./previewTypes";

export const MAX_IMAGE_PREVIEW_BYTES = 64 * 1024 * 1024;
export const MAX_WORKBOOK_PREVIEW_BYTES = 64 * 1024 * 1024;
export const MAX_TABLE_PREVIEW_BYTES = 256 * 1024 * 1024;
export const TABLE_PREVIEW_CHUNK_BYTES = 256 * 1024;
export const MAX_TABLE_ROWS = 20_000;
export const MAX_TABLE_COLUMNS = 128;
export const MAX_NPY_PREVIEW_BYTES = 4 * 1024 * 1024 * 1024;
export const MAX_TORCH_PREVIEW_BYTES = 1024 * 1024 * 1024 * 1024;
export const NPY_PREVIEW_ROWS = 512;
export const NPY_PREVIEW_COLUMNS = 256;
export const MAX_NPY_RETAINED_ROWS = 20_000;
export const MAX_TORCH_RETAINED_ROWS = 20_000;
export const MAX_TORCH_RETAINED_CELLS = 1_000_000;

type ArraySelectionRequest = {
  rowAxis: number;
  columnAxis: number | null;
  fixedIndices: number[];
};

type PreviewFileController = Pick<
  FileWorkspaceController,
  "openPreviewEntry" | "updateSession"
>;

export type PreviewWorkspaceControllerOptions = {
  getWorkspace: () => PreviewWorkspaceState;
  setWorkspace: (workspace: PreviewWorkspaceState) => void;
  getConnection: () => { connectionId: string; busy: boolean };
  getSession: (sessionId: FileSessionId) => FileSession | null;
  getActiveSessionId: () => FileSessionId;
  fileController: PreviewFileController;
  statPath: (connectionId: string, path: string) => Promise<RemoteMetadata>;
  readRemoteSnapshot: (
    connectionId: string,
    request: RemoteSnapshotRequest,
  ) => Promise<Uint8Array>;
  readRemoteByteRange: (
    connectionId: string,
    request: RemoteByteRangeRequest,
  ) => Promise<Uint8Array>;
  readWorkbookPreview: (
    connectionId: string,
    request: RemoteWorkbookPreviewRequest,
  ) => Promise<RemoteWorkbookPreviewResult>;
  readNpyPreview: (
    connectionId: string,
    request: RemoteNpyPreviewRequest,
  ) => Promise<RemoteNpyPreviewResult>;
  readTorchPreview: (
    connectionId: string,
    request: RemoteTorchPreviewRequest,
  ) => Promise<RemoteTorchPreviewResult>;
  readTorchTensorPreview: (
    connectionId: string,
    request: RemoteTorchTensorPreviewRequest,
  ) => Promise<RemoteTorchTensorPreviewResult>;
  createObjectUrl: (bytes: Uint8Array, mimeType: ImageMimeType) => string;
  revokeObjectUrl: (objectUrl: string) => void;
  setStatus: (message: string) => void;
  errorMessage?: (error: unknown) => string;
};

export function createPreviewWorkspaceState(): PreviewWorkspaceState {
  return {
    generation: 0,
    recordsBySessionId: {},
  };
}

export function activePreviewRecord(
  state: PreviewWorkspaceState,
  activeSessionId: FileSessionId,
): PreviewRecord | null {
  return state.recordsBySessionId[activeSessionId] ?? null;
}

export function createPreviewWorkspaceController(
  options: PreviewWorkspaceControllerOptions,
) {
  const tableDecoders = new Map<FileSessionId, TextDecoder>();

  function getWorkspace() {
    return options.getWorkspace();
  }

  function setWorkspace(workspace: PreviewWorkspaceState) {
    options.setWorkspace(workspace);
  }

  async function openImage(entry: RemoteEntry) {
    const connection = options.getConnection();
    if (!connection.connectionId || connection.busy) {
      options.setStatus(connection.connectionId ? "Busy" : "Not connected");
      return false;
    }

    const opened = options.fileController.openPreviewEntry(entry);
    const existing = getWorkspace().recordsBySessionId[opened.sessionId];
    if (existing?.kind === "image" && existing.path === entry.path && existing.phase !== "failed") {
      options.setStatus(existing.phase === "ready"
        ? `Previewing ${entry.name}`
        : `Loading ${entry.name}`);
      return true;
    }

    return loadImage(opened.sessionId, connection.connectionId, entry.path, entry.metadata);
  }

  async function openTable(entry: RemoteEntry) {
    const connection = options.getConnection();
    if (!connection.connectionId || connection.busy) {
      options.setStatus(connection.connectionId ? "Busy" : "Not connected");
      return false;
    }

    const opened = options.fileController.openPreviewEntry(entry);
    const existing = getWorkspace().recordsBySessionId[opened.sessionId];
    if (existing?.kind === "table" && existing.path === entry.path && existing.phase !== "failed") {
      options.setStatus(existing.phase === "ready"
        ? `Previewing ${entry.name}`
        : `Loading ${entry.name}`);
      return true;
    }

    return loadTable(
      opened.sessionId,
      connection.connectionId,
      entry.path,
      entry.metadata,
      tableDelimiterForEntry(entry),
    );
  }

  async function openWorkbook(entry: RemoteEntry) {
    const connection = options.getConnection();
    if (!connection.connectionId || connection.busy) {
      options.setStatus(connection.connectionId ? "Busy" : "Not connected");
      return false;
    }

    const opened = options.fileController.openPreviewEntry(entry);
    const existing = getWorkspace().recordsBySessionId[opened.sessionId];
    if (existing?.kind === "table" && existing.path === entry.path && existing.phase !== "failed") {
      options.setStatus(existing.phase === "ready"
        ? `Previewing ${entry.name}`
        : `Loading ${entry.name}`);
      return true;
    }

    return loadWorkbook(opened.sessionId, connection.connectionId, entry.path, entry.metadata, 0);
  }

  async function openArray(entry: RemoteEntry) {
    const connection = options.getConnection();
    if (!connection.connectionId || connection.busy) {
      options.setStatus(connection.connectionId ? "Busy" : "Not connected");
      return false;
    }

    const opened = options.fileController.openPreviewEntry(entry);
    const existing = getWorkspace().recordsBySessionId[opened.sessionId];
    if (existing?.kind === "array" && existing.path === entry.path && existing.phase !== "failed") {
      options.setStatus(existing.phase === "ready"
        ? `Previewing ${entry.name}`
        : `Loading ${entry.name}`);
      return true;
    }

    return loadArray(opened.sessionId, connection.connectionId, entry.path, entry.metadata);
  }

  async function openTorch(entry: RemoteEntry) {
    const connection = options.getConnection();
    if (!connection.connectionId || connection.busy) {
      options.setStatus(connection.connectionId ? "Busy" : "Not connected");
      return false;
    }

    const opened = options.fileController.openPreviewEntry(entry);
    const existing = getWorkspace().recordsBySessionId[opened.sessionId];
    if (existing?.kind === "torch" && existing.path === entry.path && existing.phase !== "failed") {
      options.setStatus(existing.phase === "ready"
        ? `Previewing ${entry.name}`
        : `Loading ${entry.name}`);
      return true;
    }

    return loadTorch(opened.sessionId, connection.connectionId, entry.path, entry.metadata);
  }

  async function reload(sessionId = options.getActiveSessionId()) {
    const session = options.getSession(sessionId);
    const connection = options.getConnection();
    if (
      !session
      || session.mode !== "preview"
      || !session.path
      || !session.metadata
      || !connection.connectionId
      || connection.busy
    ) {
      if (connection.connectionId && connection.busy) {
        options.setStatus("Busy");
      }
      return false;
    }
    const record = getWorkspace().recordsBySessionId[sessionId];
    if (record?.kind === "table") {
      if (record.source === "workbook") {
        return loadWorkbook(
          sessionId,
          connection.connectionId,
          session.path,
          session.metadata,
          record.sheetIndex ?? 0,
        );
      }
      return loadTable(
        sessionId,
        connection.connectionId,
        session.path,
        session.metadata,
        record.delimiter,
      );
    }
    if (record?.kind === "array") {
      return loadArray(sessionId, connection.connectionId, session.path, session.metadata);
    }
    if (record?.kind === "torch") {
      return loadTorch(sessionId, connection.connectionId, session.path, session.metadata);
    }
    return loadImage(sessionId, connection.connectionId, session.path, session.metadata);
  }

  function renamePath(oldPath: string, newPath: string) {
    const current = getWorkspace();
    let changed = false;
    const recordsBySessionId = Object.fromEntries(
      Object.entries(current.recordsBySessionId).map(([sessionId, record]) => {
        const path = renamedPath(record.path, oldPath, newPath);
        if (path === record.path) {
          return [sessionId, record];
        }
        changed = true;
        return [sessionId, {
          ...record,
          path,
          ...(record.phase === "loading"
            ? { phase: "failed" as const, error: "File was renamed; reload the preview" }
            : {}),
          requestGeneration: current.generation + 1,
        }];
      }),
    );
    if (!changed) {
      return false;
    }
    setWorkspace({
      generation: current.generation + 1,
      recordsBySessionId,
    });
    return true;
  }

  async function loadImage(
    sessionId: FileSessionId,
    connectionId: string,
    path: string,
    initialMetadata: RemoteMetadata,
  ) {
    const generation = getWorkspace().generation + 1;
    replaceRecord(sessionId, {
      kind: "image",
      sessionId,
      path,
      metadata: initialMetadata,
      phase: "loading",
      requestGeneration: generation,
      mimeType: null,
      objectUrl: "",
      error: "",
    }, generation);
    setActiveStatus(sessionId, `Loading ${path}`);

    try {
      const metadata = await options.statPath(connectionId, path);
      if (!isRequestCurrent(sessionId, connectionId, path, generation)) {
        return false;
      }
      if (metadata.size > MAX_IMAGE_PREVIEW_BYTES) {
        throw new Error("Image preview is limited to 64 MiB");
      }
      options.fileController.updateSession(sessionId, (session) =>
        updateFileSessionMetadata(session, metadata));
      updateRecord(sessionId, generation, (record) => ({ ...record, metadata }));

      const bytes = await options.readRemoteSnapshot(connectionId, {
        path: { raw: path },
        expectedSize: metadata.size,
        expectedMtimeMs: metadata.mtimeMs,
        maxBytes: MAX_IMAGE_PREVIEW_BYTES,
      });
      if (!isRequestCurrent(sessionId, connectionId, path, generation)) {
        return false;
      }

      const mimeType = detectImageMimeType(bytes);
      if (!mimeType) {
        throw new Error("The file does not contain a supported PNG, JPEG, GIF, or WebP image");
      }
      const objectUrl = options.createObjectUrl(bytes, mimeType);
      if (!isRequestCurrent(sessionId, connectionId, path, generation)) {
        options.revokeObjectUrl(objectUrl);
        return false;
      }

      updateRecord(sessionId, generation, (record) => ({
        ...record,
        phase: "ready",
        mimeType,
        objectUrl,
      }));
      setActiveStatus(sessionId, `Previewing ${path}`);
      return true;
    } catch (error) {
      if (!isRequestCurrent(sessionId, connectionId, path, generation)) {
        return false;
      }
      const message = (options.errorMessage ?? commandErrorMessage)(error);
      updateRecord(sessionId, generation, (record) => ({
        ...record,
        phase: "failed",
        error: message,
      }));
      setActiveStatus(sessionId, message);
      return false;
    }
  }

  async function loadTable(
    sessionId: FileSessionId,
    connectionId: string,
    path: string,
    initialMetadata: RemoteMetadata,
    delimiter: TableDelimiter,
  ) {
    const generation = getWorkspace().generation + 1;
    tableDecoders.set(sessionId, new TextDecoder());
    replaceRecord(sessionId, {
      kind: "table",
      sessionId,
      path,
      metadata: initialMetadata,
      phase: "loading",
      requestGeneration: generation,
      source: "delimited",
      delimiter,
      columns: [],
      rows: [],
      parserState: createDelimitedParserState(),
      nextOffset: 0,
      nextRow: 0,
      loadedBytes: 0,
      hasMore: true,
      truncated: false,
      error: "",
      sheetNames: [],
      sheetIndex: null,
      totalRows: null,
      totalColumns: null,
    }, generation);
    setActiveStatus(sessionId, `Loading ${path}`);

    try {
      const metadata = await options.statPath(connectionId, path);
      if (!isRequestCurrent(sessionId, connectionId, path, generation)) {
        return false;
      }
      if (metadata.size > MAX_TABLE_PREVIEW_BYTES) {
        throw new Error("Table preview is limited to 256 MiB");
      }
      options.fileController.updateSession(sessionId, (session) =>
        updateFileSessionMetadata(session, metadata));
      updateRecord(sessionId, generation, (record) => ({ ...record, metadata }));
      return readTableChunk(sessionId, connectionId, path, metadata, generation);
    } catch (error) {
      return failTableLoad(sessionId, connectionId, path, generation, error);
    }
  }

  async function loadWorkbook(
    sessionId: FileSessionId,
    connectionId: string,
    path: string,
    initialMetadata: RemoteMetadata,
    sheetIndex: number,
  ) {
    const generation = getWorkspace().generation + 1;
    replaceRecord(sessionId, {
      kind: "table",
      sessionId,
      path,
      metadata: initialMetadata,
      phase: "loading",
      requestGeneration: generation,
      source: "workbook",
      delimiter: ",",
      columns: [],
      rows: [],
      parserState: null,
      nextOffset: 0,
      nextRow: 0,
      loadedBytes: 0,
      hasMore: true,
      truncated: false,
      error: "",
      sheetNames: [],
      sheetIndex,
      totalRows: null,
      totalColumns: null,
    }, generation);
    setActiveStatus(sessionId, `Loading ${path}`);

    try {
      const metadata = await options.statPath(connectionId, path);
      if (!isRequestCurrent(sessionId, connectionId, path, generation)) {
        return false;
      }
      if (metadata.size > MAX_WORKBOOK_PREVIEW_BYTES) {
        throw new Error("Workbook preview is limited to 64 MiB");
      }
      options.fileController.updateSession(sessionId, (session) =>
        updateFileSessionMetadata(session, metadata));
      updateRecord(sessionId, generation, (record) => ({ ...record, metadata }));
      return readWorkbookPage(
        sessionId,
        connectionId,
        path,
        metadata,
        generation,
        sheetIndex,
        0,
      );
    } catch (error) {
      return failTableLoad(sessionId, connectionId, path, generation, error);
    }
  }

  async function loadArray(
    sessionId: FileSessionId,
    connectionId: string,
    path: string,
    initialMetadata: RemoteMetadata,
    selection: ArraySelectionRequest = {
      rowAxis: 0,
      columnAxis: null,
      fixedIndices: [],
    },
  ) {
    const generation = getWorkspace().generation + 1;
    replaceRecord(sessionId, {
      kind: "array",
      sessionId,
      path,
      metadata: initialMetadata,
      phase: "loading",
      requestGeneration: generation,
      dtype: "",
      shape: [],
      rowAxis: selection.rowAxis,
      columnAxis: selection.columnAxis,
      fixedIndices: selection.fixedIndices,
      fortranOrder: false,
      dataOffset: 0,
      columns: [],
      rows: [],
      startRow: 0,
      nextRow: 0,
      totalRows: 0,
      totalColumns: 0,
      hasMore: true,
      truncated: false,
      error: "",
    }, generation);
    setActiveStatus(sessionId, `Loading ${path}`);

    try {
      const metadata = await options.statPath(connectionId, path);
      if (!isRequestCurrent(sessionId, connectionId, path, generation)) {
        return false;
      }
      if (metadata.size > MAX_NPY_PREVIEW_BYTES) {
        throw new Error("NPY preview is limited to 4 GiB");
      }
      options.fileController.updateSession(sessionId, (session) =>
        updateFileSessionMetadata(session, metadata));
      updateRecord(sessionId, generation, (record) => ({ ...record, metadata }));
      return readArrayPage(sessionId, connectionId, path, metadata, generation, 0, false);
    } catch (error) {
      return failArrayLoad(sessionId, connectionId, path, generation, error);
    }
  }

  async function loadTorch(
    sessionId: FileSessionId,
    connectionId: string,
    path: string,
    initialMetadata: RemoteMetadata,
  ) {
    const generation = getWorkspace().generation + 1;
    replaceRecord(sessionId, {
      kind: "torch",
      sessionId,
      path,
      metadata: initialMetadata,
      phase: "loading",
      requestGeneration: generation,
      format: "unknown",
      archiveRoot: null,
      storageCount: 0,
      storageBytes: 0,
      hasDataPickle: false,
      valueNodes: [],
      valueTruncated: false,
      valueError: "",
      tensorView: null,
      truncated: false,
      message: "Reading checkpoint metadata...",
      error: "",
    }, generation);
    setActiveStatus(sessionId, `Loading ${path}`);

    try {
      const metadata = await options.statPath(connectionId, path);
      if (!isRequestCurrent(sessionId, connectionId, path, generation)) {
        return false;
      }
      options.fileController.updateSession(sessionId, (session) =>
        updateFileSessionMetadata(session, metadata));
      updateRecord(sessionId, generation, (record) => ({ ...record, metadata }));

      const result = await options.readTorchPreview(connectionId, {
        path: { raw: path },
        expectedSize: metadata.size,
        expectedMtimeMs: metadata.mtimeMs,
        maxFileBytes: MAX_TORCH_PREVIEW_BYTES,
      });
      if (!isRequestCurrent(sessionId, connectionId, path, generation)) {
        return false;
      }
      updateRecord(sessionId, generation, (record) => applyTorchResult(record, result));
      setActiveStatus(sessionId, `Previewing ${path}`);
      return true;
    } catch (error) {
      if (!isRequestCurrent(sessionId, connectionId, path, generation)) {
        return false;
      }
      const message = (options.errorMessage ?? commandErrorMessage)(error);
      updateRecord(sessionId, generation, (record) => ({
        ...record,
        phase: "failed",
        error: message,
      }));
      setActiveStatus(sessionId, message);
      return false;
    }
  }

  async function selectArrayAxes(
    rowAxis: number,
    columnAxis: number | null,
    fixedIndices: number[],
    sessionId = options.getActiveSessionId(),
  ) {
    const connection = options.getConnection();
    const session = options.getSession(sessionId);
    const record = getWorkspace().recordsBySessionId[sessionId];
    if (
      !session
      || session.mode !== "preview"
      || !session.path
      || !session.metadata
      || !connection.connectionId
      || connection.busy
      || record?.kind !== "array"
      || rowAxis < 0
      || rowAxis >= record.shape.length
      || (columnAxis !== null && (
        columnAxis < 0
        || columnAxis >= record.shape.length
        || columnAxis === rowAxis
      ))
    ) {
      if (connection.connectionId && connection.busy) {
        options.setStatus("Busy");
      }
      return false;
    }
    if (record.shape.length >= 2 && columnAxis === null) {
      return false;
    }
    if (fixedIndices.length !== 0 && fixedIndices.length !== record.shape.length) {
      return false;
    }
    const normalizedFixedIndices = fixedIndices.length === 0
      ? record.shape.map(() => 0)
      : fixedIndices.map((index) => Math.max(0, Math.min(index, Number.MAX_SAFE_INTEGER)));
    for (let axis = 0; axis < record.shape.length; axis += 1) {
      if (axis !== rowAxis && axis !== columnAxis
        && normalizedFixedIndices[axis] >= record.shape[axis]) {
        return false;
      }
    }
    return loadArray(
      sessionId,
      connection.connectionId,
      session.path,
      session.metadata,
      { rowAxis, columnAxis, fixedIndices: normalizedFixedIndices },
    );
  }

  async function loadMore(sessionId = options.getActiveSessionId()) {
    const connection = options.getConnection();
    const session = options.getSession(sessionId);
    const record = getWorkspace().recordsBySessionId[sessionId];
    if (
      !session
      || session.mode !== "preview"
      || !session.path
      || !session.metadata
      || !connection.connectionId
      || connection.busy
      || !record
      || (record.kind !== "table" && record.kind !== "array")
      || record.phase !== "ready"
      || !record.hasMore
    ) {
      if (connection.connectionId && connection.busy) {
        options.setStatus("Busy");
      }
      return false;
    }

    const generation = getWorkspace().generation + 1;
    if (record.kind === "array") {
      updateRecord(sessionId, record.requestGeneration, (current) => ({
        ...current,
        phase: "loading",
        requestGeneration: generation,
      }));
      setWorkspace({
        ...getWorkspace(),
        generation,
      });
      return readArrayPage(
        sessionId,
        connection.connectionId,
        session.path,
        record.metadata,
        generation,
        record.nextRow,
        true,
      );
    }
    if (record.kind !== "table") {
      return false;
    }
    if (record.source === "workbook") {
      updateRecord(sessionId, record.requestGeneration, (current) => ({
        ...current,
        phase: "loading",
        requestGeneration: generation,
      }));
      setWorkspace({
        ...getWorkspace(),
        generation,
      });
      return readWorkbookPage(
        sessionId,
        connection.connectionId,
        session.path,
        record.metadata,
        generation,
        record.sheetIndex ?? 0,
        record.nextRow,
      );
    }
    updateRecord(sessionId, record.requestGeneration, (current) => ({
      ...current,
      phase: "loading",
      requestGeneration: generation,
    }));
    setWorkspace({
      ...getWorkspace(),
      generation,
    });
    return readTableChunk(sessionId, connection.connectionId, session.path, record.metadata, generation);
  }

  async function selectSheet(
    sheetIndex: number,
    sessionId = options.getActiveSessionId(),
  ) {
    const connection = options.getConnection();
    const session = options.getSession(sessionId);
    const record = getWorkspace().recordsBySessionId[sessionId];
    if (
      !session
      || session.mode !== "preview"
      || !session.path
      || !session.metadata
      || !connection.connectionId
      || connection.busy
      || record?.kind !== "table"
      || record.source !== "workbook"
      || sheetIndex < 0
      || sheetIndex >= record.sheetNames.length
    ) {
      if (connection.connectionId && connection.busy) {
        options.setStatus("Busy");
      }
      return false;
    }
    return loadWorkbook(
      sessionId,
      connection.connectionId,
      session.path,
      session.metadata,
      sheetIndex,
    );
  }

  async function readTableChunk(
    sessionId: FileSessionId,
    connectionId: string,
    path: string,
    metadata: RemoteMetadata,
    generation: number,
  ) {
    const record = getWorkspace().recordsBySessionId[sessionId];
    if (record?.kind !== "table" || record.requestGeneration !== generation) {
      return false;
    }

    try {
      const bytes = await options.readRemoteByteRange(connectionId, {
        path: { raw: path },
        offset: record.nextOffset,
        maxBytes: TABLE_PREVIEW_CHUNK_BYTES,
        expectedSize: metadata.size,
        expectedMtimeMs: metadata.mtimeMs,
        maxFileBytes: MAX_TABLE_PREVIEW_BYTES,
      });
      if (!isRequestCurrent(sessionId, connectionId, path, generation)) {
        return false;
      }

      const hasMore = record.nextOffset + bytes.length < metadata.size;
      if (bytes.length === 0 && hasMore) {
        throw new Error("The table preview returned an empty page before EOF");
      }
      const decoder = tableDecoders.get(sessionId) ?? new TextDecoder();
      tableDecoders.set(sessionId, decoder);
      const text = decoder.decode(bytes, { stream: hasMore });
      const parsed = consumeDelimitedText(
        record.parserState ?? createDelimitedParserState(),
        text,
        record.delimiter,
        !hasMore,
      );
      const updated = updateRecord(sessionId, generation, (current) =>
        current.kind === "table"
          ? applyParsedTableRows(current, parsed.rows, parsed.state, bytes.length, hasMore)
          : current);
      if (!updated) {
        return false;
      }
      const next = getWorkspace().recordsBySessionId[sessionId];
      if (next?.kind === "table" && !next.hasMore) {
        tableDecoders.delete(sessionId);
      }
      setActiveStatus(sessionId, next?.kind === "table"
        ? `Previewing ${path} | ${next.rows.length} rows`
        : `Previewing ${path}`);
      return true;
    } catch (error) {
      return failTableLoad(sessionId, connectionId, path, generation, error);
    }
  }

  async function readWorkbookPage(
    sessionId: FileSessionId,
    connectionId: string,
    path: string,
    metadata: RemoteMetadata,
    generation: number,
    sheetIndex: number,
    startRow: number,
  ) {
    try {
      const result = await options.readWorkbookPreview(connectionId, {
        path: { raw: path },
        expectedSize: metadata.size,
        expectedMtimeMs: metadata.mtimeMs,
        maxBytes: MAX_WORKBOOK_PREVIEW_BYTES,
        sheetIndex,
        startRow,
        maxRows: 512,
        maxColumns: MAX_TABLE_COLUMNS,
      });
      if (!isRequestCurrent(sessionId, connectionId, path, generation)) {
        return false;
      }
      const updated = updateRecord(sessionId, generation, (current) =>
        current.kind === "table" && current.source === "workbook"
          ? applyWorkbookPage(current, result)
          : current);
      if (!updated) {
        return false;
      }
      const next = getWorkspace().recordsBySessionId[sessionId];
      setActiveStatus(sessionId, next?.kind === "table"
        ? `Previewing ${path} | ${next.rows.length} rows`
        : `Previewing ${path}`);
      return true;
    } catch (error) {
      return failTableLoad(sessionId, connectionId, path, generation, error);
    }
  }

  async function readArrayPage(
    sessionId: FileSessionId,
    connectionId: string,
    path: string,
    metadata: RemoteMetadata,
    generation: number,
    startRow: number,
    append: boolean,
  ) {
    try {
      const record = getWorkspace().recordsBySessionId[sessionId];
      if (record?.kind !== "array") {
        return false;
      }
      const result = await options.readNpyPreview(connectionId, {
        path: { raw: path },
        expectedSize: metadata.size,
        expectedMtimeMs: metadata.mtimeMs,
        maxFileBytes: MAX_NPY_PREVIEW_BYTES,
        rowAxis: record.rowAxis,
        columnAxis: record.columnAxis,
        fixedIndices: record.fixedIndices,
        startRow,
        maxRows: Math.min(
          NPY_PREVIEW_ROWS,
          Math.max(1, MAX_NPY_RETAINED_ROWS - startRow),
        ),
        maxColumns: NPY_PREVIEW_COLUMNS,
      });
      if (!isRequestCurrent(sessionId, connectionId, path, generation)) {
        return false;
      }
      validateArrayPage(result, startRow);
      const updated = updateRecord(sessionId, generation, (current) =>
        current.kind === "array"
          ? applyArrayPage(current, result, append)
          : current);
      if (!updated) {
        return false;
      }
      const next = getWorkspace().recordsBySessionId[sessionId];
      setActiveStatus(sessionId, next?.kind === "array"
        ? `Previewing ${path} | ${next.nextRow}/${next.totalRows} rows`
        : `Previewing ${path}`);
      return true;
    } catch (error) {
      return failArrayLoad(sessionId, connectionId, path, generation, error);
    }
  }

  function failTableLoad(
    sessionId: FileSessionId,
    connectionId: string,
    path: string,
    generation: number,
    error: unknown,
  ) {
    if (!isRequestCurrent(sessionId, connectionId, path, generation)) {
      return false;
    }
    tableDecoders.delete(sessionId);
    const message = (options.errorMessage ?? commandErrorMessage)(error);
    updateRecord(sessionId, generation, (record) => ({
      ...record,
      phase: "failed",
      error: message,
    }));
    setActiveStatus(sessionId, message);
    return false;
  }

  function failArrayLoad(
    sessionId: FileSessionId,
    connectionId: string,
    path: string,
    generation: number,
    error: unknown,
  ) {
    if (!isRequestCurrent(sessionId, connectionId, path, generation)) {
      return false;
    }
    const message = (options.errorMessage ?? commandErrorMessage)(error);
    updateRecord(sessionId, generation, (record) => ({
      ...record,
      phase: "failed",
      error: message,
    }));
    setActiveStatus(sessionId, message);
    return false;
  }

  async function selectTorchTensor(
    nodeId: number,
    sessionId = options.getActiveSessionId(),
  ) {
    const record = getWorkspace().recordsBySessionId[sessionId];
    const node = record?.kind === "torch"
      ? record.valueNodes.find((candidate) => candidate.id === nodeId && candidate.kind === "tensor")
      : null;
    if (!node) {
      return false;
    }
    if (record?.kind === "torch" && record.tensorView?.nodeId === nodeId) {
      if (record.tensorView.phase !== "failed") {
        return true;
      }
    }
    const rowAxis = 0;
    const columnAxis = node.shape.length > 1 ? 1 : null;
    return loadTorchTensorPage(
      sessionId,
      nodeId,
      rowAxis,
      columnAxis,
      node.shape.map(() => 0),
      0,
      false,
    );
  }

  async function selectTorchTensorAxes(
    nodeId: number,
    rowAxis: number,
    columnAxis: number | null,
    fixedIndices: number[],
    sessionId = options.getActiveSessionId(),
  ) {
    const record = getWorkspace().recordsBySessionId[sessionId];
    const node = record?.kind === "torch"
      ? record.valueNodes.find((candidate) => candidate.id === nodeId && candidate.kind === "tensor")
      : null;
    if (
      !node
      || (node.shape.length > 0 && (rowAxis < 0 || rowAxis >= node.shape.length))
      || (node.shape.length > 1 && (
        columnAxis === null
        || columnAxis < 0
        || columnAxis >= node.shape.length
        || columnAxis === rowAxis
      ))
      || (fixedIndices.length !== 0 && fixedIndices.length !== node.shape.length)
    ) {
      return false;
    }
    const normalized = fixedIndices.length === 0
      ? node.shape.map(() => 0)
      : fixedIndices.map((index) => Math.max(0, Math.floor(index)));
    for (let axis = 0; axis < node.shape.length; axis += 1) {
      if (axis !== rowAxis && axis !== columnAxis && normalized[axis] >= node.shape[axis]) {
        return false;
      }
    }
    return loadTorchTensorPage(
      sessionId,
      nodeId,
      rowAxis,
      columnAxis,
      normalized,
      0,
      false,
    );
  }

  async function loadMoreTorchTensor(sessionId = options.getActiveSessionId()) {
    const record = getWorkspace().recordsBySessionId[sessionId];
    if (
      record?.kind !== "torch"
      || !record.tensorView
      || record.tensorView.phase !== "ready"
      || !record.tensorView.hasMore
    ) {
      return false;
    }
    const view = record.tensorView;
    return loadTorchTensorPage(
      sessionId,
      view.nodeId,
      view.rowAxis,
      view.columnAxis,
      view.fixedIndices,
      view.nextRow,
      true,
    );
  }

  async function loadTorchTensorPage(
    sessionId: FileSessionId,
    nodeId: number,
    rowAxis: number,
    columnAxis: number | null,
    fixedIndices: number[],
    startRow: number,
    append: boolean,
  ) {
    const connection = options.getConnection();
    const session = options.getSession(sessionId);
    const record = getWorkspace().recordsBySessionId[sessionId];
    if (
      !connection.connectionId
      || connection.busy
      || !session?.path
      || !session.metadata
      || record?.kind !== "torch"
    ) {
      return false;
    }
    const node = record.valueNodes.find((candidate) => candidate.id === nodeId);
    if (!node || node.kind !== "tensor") {
      return false;
    }
    const displayedColumns = columnAxis === null
      ? 1
      : Math.min(node.shape[columnAxis] ?? 1, NPY_PREVIEW_COLUMNS);
    const retainedRowLimit = Math.min(
      MAX_TORCH_RETAINED_ROWS,
      Math.max(1, Math.floor(MAX_TORCH_RETAINED_CELLS / Math.max(displayedColumns, 1))),
    );
    if (startRow >= retainedRowLimit) {
      return false;
    }
    const generation = getWorkspace().generation + 1;
    const previousRows = append && record.tensorView?.nodeId === nodeId
      ? record.tensorView.rows
      : [];
    updateRecord(sessionId, record.requestGeneration, (current) => current.kind === "torch"
      ? {
          ...current,
          requestGeneration: generation,
          tensorView: {
            nodeId,
            phase: "loading",
            dtype: node.dtype ?? "",
            shape: node.shape,
            rowAxis,
            columnAxis,
            fixedIndices,
            columns: append ? current.tensorView?.columns ?? [] : [],
            rows: previousRows,
            startRow: append ? current.tensorView?.startRow ?? 0 : 0,
            nextRow: startRow,
            totalRows: current.tensorView?.totalRows ?? 0,
            totalColumns: current.tensorView?.totalColumns ?? 0,
            hasMore: false,
            truncated: false,
            error: "",
          },
        }
      : current);
    setWorkspace({ ...getWorkspace(), generation });
    try {
      const result = await options.readTorchTensorPreview(connection.connectionId, {
        path: { raw: session.path },
        expectedSize: session.metadata.size,
        expectedMtimeMs: session.metadata.mtimeMs,
        nodeId,
        rowAxis,
        columnAxis,
        fixedIndices,
        startRow,
        maxRows: Math.min(NPY_PREVIEW_ROWS, retainedRowLimit - startRow),
        maxColumns: NPY_PREVIEW_COLUMNS,
      });
      if (!isRequestCurrent(sessionId, connection.connectionId, session.path, generation)) {
        return false;
      }
      if (result.nodeId !== nodeId || result.startRow !== startRow) {
        throw new Error("Tensor preview returned an invalid page");
      }
      const rows = append ? [...previousRows, ...result.rows] : result.rows;
      const reachedRowLimit = result.hasNext && result.nextRow >= retainedRowLimit;
      updateRecord(sessionId, generation, (current) => current.kind === "torch"
        ? {
            ...current,
            tensorView: {
              nodeId,
              phase: "ready",
              dtype: result.dtype,
              shape: result.shape,
              rowAxis: result.rowAxis,
              columnAxis: result.columnAxis,
              fixedIndices: result.fixedIndices,
              columns: result.columns,
              rows,
              startRow: append ? current.tensorView?.startRow ?? 0 : result.startRow,
              nextRow: result.nextRow,
              totalRows: result.totalRows,
              totalColumns: result.totalColumns,
              hasMore: result.hasNext && !reachedRowLimit,
              truncated: result.truncated || reachedRowLimit,
              error: "",
            },
          }
        : current);
      return true;
    } catch (error) {
      if (!isRequestCurrent(sessionId, connection.connectionId, session.path, generation)) {
        return false;
      }
      const message = (options.errorMessage ?? commandErrorMessage)(error);
      updateRecord(sessionId, generation, (current) => current.kind === "torch"
        ? {
            ...current,
            tensorView: current.tensorView
              ? { ...current.tensorView, phase: "failed", error: message }
              : null,
          }
        : current);
      return false;
    }
  }

  function removeSessions(sessionIds: FileSessionId[]) {
    if (sessionIds.length === 0) {
      return;
    }
    const ids = new Set(sessionIds);
    const current = getWorkspace();
    const recordsBySessionId = { ...current.recordsBySessionId };
    for (const sessionId of ids) {
      tableDecoders.delete(sessionId);
      revokeRecord(recordsBySessionId[sessionId]);
      delete recordsBySessionId[sessionId];
    }
    setWorkspace({
      generation: current.generation + 1,
      recordsBySessionId,
    });
  }

  function reset() {
    tableDecoders.clear();
    for (const record of Object.values(getWorkspace().recordsBySessionId)) {
      revokeRecord(record);
    }
    setWorkspace({
      generation: getWorkspace().generation + 1,
      recordsBySessionId: {},
    });
  }

  function replaceRecord(
    sessionId: FileSessionId,
    record: PreviewRecord,
    generation: number,
  ) {
    const current = getWorkspace();
    revokeRecord(current.recordsBySessionId[sessionId]);
    setWorkspace({
      generation,
      recordsBySessionId: {
        ...current.recordsBySessionId,
        [sessionId]: record,
      },
    });
  }

  function updateRecord(
    sessionId: FileSessionId,
    generation: number,
    update: (record: PreviewRecord) => PreviewRecord,
  ) {
    const current = getWorkspace();
    const record = current.recordsBySessionId[sessionId];
    if (!record || record.requestGeneration !== generation) {
      return false;
    }
    setWorkspace({
      ...current,
      recordsBySessionId: {
        ...current.recordsBySessionId,
        [sessionId]: update(record),
      },
    });
    return true;
  }

  function isRequestCurrent(
    sessionId: FileSessionId,
    connectionId: string,
    path: string,
    generation: number,
  ) {
    const connection = options.getConnection();
    const session = options.getSession(sessionId);
    const record = getWorkspace().recordsBySessionId[sessionId];
    return connection.connectionId === connectionId
      && session?.mode === "preview"
      && session.path === path
      && record?.requestGeneration === generation;
  }

  function revokeRecord(record: PreviewRecord | undefined) {
    if (record?.kind === "image" && record.objectUrl) {
      options.revokeObjectUrl(record.objectUrl);
    }
  }

  function setActiveStatus(sessionId: FileSessionId, message: string) {
    if (options.getActiveSessionId() === sessionId) {
      options.setStatus(message);
    }
  }

  return {
    openImage,
    openTable,
    openWorkbook,
    openArray,
    openTorch,
    selectTorchTensor,
    selectTorchTensorAxes,
    loadMoreTorchTensor,
    selectArrayAxes,
    reload,
    loadMore,
    selectSheet,
    renamePath,
    removeSessions,
    reset,
  };
}

function renamedPath(path: string, oldPath: string, newPath: string) {
  if (path === oldPath) {
    return newPath;
  }
  const prefix = oldPath === "/" ? "/" : `${oldPath}/`;
  return path.startsWith(prefix) ? `${newPath}${path.slice(oldPath.length)}` : path;
}

function applyArrayPage(
  record: ArrayPreviewRecord,
  result: RemoteNpyPreviewResult,
  append: boolean,
): ArrayPreviewRecord {
  const rows = append && result.startRow === record.nextRow
    ? [...record.rows, ...result.rows]
    : result.rows;
  const reachedRowLimit = result.hasNext && result.nextRow >= MAX_NPY_RETAINED_ROWS;
  return {
    ...record,
    phase: "ready",
    dtype: result.dtype,
    shape: result.shape,
    rowAxis: result.rowAxis,
    columnAxis: result.columnAxis,
    fixedIndices: result.fixedIndices,
    fortranOrder: result.fortranOrder,
    dataOffset: result.dataOffset,
    columns: result.columns,
    rows,
    startRow: append ? record.startRow : result.startRow,
    nextRow: result.nextRow,
    totalRows: result.totalRows,
    totalColumns: result.totalColumns,
    hasMore: result.hasNext && !reachedRowLimit,
    truncated: result.truncated || reachedRowLimit,
    error: "",
  };
}

function applyTorchResult(
  record: PreviewRecord,
  result: RemoteTorchPreviewResult,
): TorchPreviewRecord {
  if (record.kind !== "torch") {
    throw new Error("Checkpoint preview returned for a non-checkpoint session");
  }
  return {
    ...record,
    phase: "ready",
    format: result.format,
    archiveRoot: result.archiveRoot,
    storageCount: result.storageCount,
    storageBytes: result.storageBytes,
    hasDataPickle: result.hasDataPickle,
    valueNodes: result.valueNodes,
    valueTruncated: result.valueTruncated,
    valueError: result.valueError ?? "",
    tensorView: null,
    truncated: result.truncated,
    message: result.message,
    error: "",
  };
}

function validateArrayPage(result: RemoteNpyPreviewResult, requestedStartRow: number) {
  if (
    result.startRow !== requestedStartRow
    || result.nextRow < result.startRow
    || result.nextRow > result.totalRows
    || result.rows.length !== result.nextRow - result.startRow
    || result.columns.length > result.totalColumns
  ) {
    throw new Error("Array preview returned an invalid row page");
  }
}

function applyParsedTableRows(
  record: TablePreviewRecord,
  parsedRows: string[][],
  parserState: TablePreviewRecord["parserState"],
  bytesRead: number,
  hasMore: boolean,
): TablePreviewRecord {
  let columns = record.columns;
  let rowsToAdd = parsedRows;

  if (columns.length === 0 && parsedRows.length > 0) {
    const header = parsedRows[0].slice(0, MAX_TABLE_COLUMNS);
    columns = header.map((value, index) => value.trim() || `Column ${index + 1}`);
    rowsToAdd = parsedRows.slice(1);
  }

  const maxRowColumns = Math.min(
    MAX_TABLE_COLUMNS,
    Math.max(columns.length, ...rowsToAdd.map((row) => row.length), 0),
  );
  while (columns.length < maxRowColumns) {
    columns = [...columns, `Column ${columns.length + 1}`];
  }

  const rows = [...record.rows, ...rowsToAdd.slice(0, MAX_TABLE_ROWS)]
    .slice(0, MAX_TABLE_ROWS)
    .map((row) => row.slice(0, MAX_TABLE_COLUMNS));
  const truncated = record.truncated
    || record.rows.length + rowsToAdd.length > MAX_TABLE_ROWS
    || parsedRows.some((row) => row.length > MAX_TABLE_COLUMNS);

  return {
    ...record,
    phase: "ready",
    parserState,
    columns,
    rows,
    nextOffset: record.nextOffset + bytesRead,
    loadedBytes: record.loadedBytes + bytesRead,
    hasMore: !truncated && hasMore,
    truncated,
  };
}

function applyWorkbookPage(
  record: TablePreviewRecord,
  result: RemoteWorkbookPreviewResult,
): TablePreviewRecord {
  return {
    ...record,
    phase: "ready",
    columns: result.columns,
    rows: [...record.rows, ...result.rows].slice(0, MAX_TABLE_ROWS),
    parserState: null,
    nextRow: result.nextRow,
    hasMore: result.hasNext && record.rows.length + result.rows.length < MAX_TABLE_ROWS,
    truncated: result.truncated || record.rows.length + result.rows.length > MAX_TABLE_ROWS,
    sheetNames: result.sheetNames,
    sheetIndex: result.sheetIndex,
    totalRows: result.totalRows,
    totalColumns: result.totalColumns,
  };
}
