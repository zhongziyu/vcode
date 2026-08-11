import { describe, expect, it, vi } from "vitest";
import type {
  RemoteEntry,
  RemoteMetadata,
  RemoteTorchTensorPreviewResult,
} from "../api/api";
import {
  createFileWorkspaceController,
  createFileWorkspaceState,
  type FileWorkspaceState,
} from "../active-file/fileWorkspaceController";
import {
  activePreviewRecord,
  createPreviewWorkspaceController,
  createPreviewWorkspaceState,
  type PreviewWorkspaceControllerOptions,
} from "./previewWorkspaceController";
import type { PreviewWorkspaceState } from "./previewTypes";

function metadata(size = 8): RemoteMetadata {
  return {
    kind: "file",
    size,
    mtimeMs: 1_000,
    permissions: 0o644,
    uid: null,
    gid: null,
  };
}

function entry(path = "/work/chart.png"): RemoteEntry {
  return {
    path,
    name: path.split("/").at(-1) ?? path,
    metadata: metadata(),
  };
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((resolvePromise) => {
    resolve = resolvePromise;
  });
  return { promise, resolve };
}

function harness(overrides: Partial<PreviewWorkspaceControllerOptions> = {}) {
  let fileWorkspace = createFileWorkspaceState();
  let previewWorkspace = createPreviewWorkspaceState();
  const statuses: string[] = [];
  const fileController = createFileWorkspaceController({
    getWorkspace: () => fileWorkspace,
    setWorkspace: (next) => {
      fileWorkspace = next;
    },
  });
  const statPath = vi.fn(async () => metadata());
  const readRemoteSnapshot = vi.fn(async () =>
    new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
  const readRemoteByteRange = vi.fn(async () =>
    new TextEncoder().encode("name,score\na,1\nb,2\n"));
  const readWorkbookPreview = vi.fn(async () => ({
    sheetNames: ["Sheet1"],
    sheetIndex: 0,
    sheetName: "Sheet1",
    columns: ["A", "B"],
    rows: [["name", "score"], ["a", "1"]],
    startRow: 0,
    nextRow: 2,
    totalRows: 2,
    totalColumns: 2,
    hasNext: false,
    truncated: false,
  }));
  const readNpyPreview = vi.fn(async () => ({
    dtype: "float32",
    shape: [2, 2],
    fortranOrder: false,
    dataOffset: 128,
    rowAxis: 0,
    columnAxis: 1,
    fixedIndices: [0, 0],
    columns: ["0", "1"],
    rows: [["1", "2"], ["3", "4"]],
    startRow: 0,
    nextRow: 2,
    totalRows: 2,
    totalColumns: 2,
    hasNext: false,
    truncated: false,
  }));
  const readTorchPreview = vi.fn(async () => ({
    format: "torchZip" as const,
    fileSize: 128,
    archiveRoot: "archive",
    storageCount: 1,
    storageBytes: 64,
    hasDataPickle: true,
    valueNodes: [
      {
        id: 0,
        parentId: null,
        key: "root",
        kind: "dict",
        typeName: "dict",
        summary: "1 entries",
        childCount: 1,
        dtype: null,
        shape: [],
        stride: [],
        storageKey: null,
        storageSize: null,
        storageOffset: null,
        numel: null,
      },
      {
        id: 1,
        parentId: 0,
        key: "weights",
        kind: "tensor",
        typeName: "torch.Tensor",
        summary: "float32 ([2, 2])",
        childCount: 0,
        dtype: "float32",
        shape: [2, 2],
        stride: [2, 1],
        storageKey: "0",
        storageSize: 4,
        storageOffset: 0,
        numel: 4,
      },
    ],
    valueTruncated: false,
    valueError: null,
    truncated: false,
    message: "Read-only PyTorch ZIP metadata. data.pkl is intentionally not deserialized",
  }));
  const readTorchTensorPreview = vi.fn(async () => ({
    nodeId: 1,
    dtype: "float32",
    shape: [2, 2],
    rowAxis: 0,
    columnAxis: 1,
    fixedIndices: [0, 0],
    columns: ["0", "1"],
    rows: [["1", "2"], ["3", "4"]],
    startRow: 0,
    nextRow: 2,
    totalRows: 2,
    totalColumns: 2,
    hasNext: false,
    truncated: false,
  }));
  const createObjectUrl = vi.fn(() => "blob:image-1");
  const revokeObjectUrl = vi.fn();
  const options: PreviewWorkspaceControllerOptions = {
    getWorkspace: () => previewWorkspace,
    setWorkspace: (next) => {
      previewWorkspace = next;
    },
    getConnection: () => ({ connectionId: "conn-1", busy: false }),
    getSession: (sessionId) => fileWorkspace.registry.sessionsById[sessionId] ?? null,
    getActiveSessionId: () => fileWorkspace.registry.activeSessionId,
    fileController,
    statPath,
    readRemoteSnapshot,
    readRemoteByteRange,
    readWorkbookPreview,
    readNpyPreview,
    readTorchPreview,
    readTorchTensorPreview,
    createObjectUrl,
    revokeObjectUrl,
    setStatus: (message) => statuses.push(message),
    ...overrides,
  };
  const controller = createPreviewWorkspaceController(options);

  return {
    controller,
    fileController,
    statuses,
    statPath,
    readRemoteSnapshot,
    readRemoteByteRange,
    readWorkbookPreview,
    readNpyPreview,
    readTorchPreview,
    readTorchTensorPreview,
    createObjectUrl,
    revokeObjectUrl,
    get fileWorkspace(): FileWorkspaceState {
      return fileWorkspace;
    },
    get previewWorkspace(): PreviewWorkspaceState {
      return previewWorkspace;
    },
  };
}

describe("previewWorkspaceController", () => {
  it("opens a validated image snapshot without retaining its bytes", async () => {
    const app = harness();

    expect(await app.controller.openImage(entry())).toBe(true);

    const sessionId = app.fileWorkspace.registry.activeSessionId;
    expect(app.fileWorkspace.registry.sessionsById[sessionId]).toMatchObject({
      path: "/work/chart.png",
      mode: "preview",
    });
    expect(app.readRemoteSnapshot).toHaveBeenCalledWith("conn-1", {
      path: { raw: "/work/chart.png" },
      expectedSize: 8,
      expectedMtimeMs: 1_000,
      maxBytes: 64 * 1024 * 1024,
    });
    expect(activePreviewRecord(app.previewWorkspace, sessionId)).toMatchObject({
      phase: "ready",
      mimeType: "image/png",
      objectUrl: "blob:image-1",
    });
    expect(app.previewWorkspace).not.toHaveProperty("bytes");
  });

  it("keeps an error tab when the extension does not match the payload", async () => {
    const app = harness({
      readRemoteSnapshot: async () => new TextEncoder().encode("not an image"),
    });

    expect(await app.controller.openImage(entry())).toBe(false);

    const sessionId = app.fileWorkspace.registry.activeSessionId;
    expect(activePreviewRecord(app.previewWorkspace, sessionId)).toMatchObject({
      phase: "failed",
      objectUrl: "",
    });
    expect(app.createObjectUrl).not.toHaveBeenCalled();
  });

  it("loads CSV rows incrementally without retaining the raw source", async () => {
    const app = harness({
      statPath: vi.fn(async () => metadata(19)),
      readRemoteByteRange: vi.fn(async () =>
        new TextEncoder().encode("name,score\na,1\nb,2\n")),
    });
    const csvEntry = entry("/work/data.csv");

    expect(await app.controller.openTable(csvEntry)).toBe(true);

    const sessionId = app.fileWorkspace.registry.activeSessionId;
    expect(activePreviewRecord(app.previewWorkspace, sessionId)).toMatchObject({
      kind: "table",
      columns: ["name", "score"],
      rows: [["a", "1"], ["b", "2"]],
      hasMore: false,
      loadedBytes: 19,
    });
    expect(app.previewWorkspace).not.toHaveProperty("bytes");
  });

  it("continues a quoted or partial row from the next byte range", async () => {
    const chunks = [
      new TextEncoder().encode("name,score\na"),
      new TextEncoder().encode(",1\nb,2\n"),
    ];
    const readRemoteByteRange = vi.fn(async () => chunks.shift() ?? new Uint8Array());
    const app = harness({
      statPath: vi.fn(async () => metadata(19)),
      readRemoteByteRange,
    });

    expect(await app.controller.openTable(entry("/work/data.csv"))).toBe(true);
    const sessionId = app.fileWorkspace.registry.activeSessionId;
    expect(activePreviewRecord(app.previewWorkspace, sessionId)).toMatchObject({
      columns: ["name", "score"],
      rows: [],
      hasMore: true,
    });

    expect(await app.controller.loadMore(sessionId)).toBe(true);
    expect(activePreviewRecord(app.previewWorkspace, sessionId)).toMatchObject({
      rows: [["a", "1"], ["b", "2"]],
      hasMore: false,
    });
    expect(readRemoteByteRange).toHaveBeenNthCalledWith(2, "conn-1", expect.objectContaining({
      offset: 12,
      expectedSize: 19,
    }));
  });

  it("loads workbook rows and switches worksheets", async () => {
    const readWorkbookPreview = vi.fn()
      .mockResolvedValueOnce({
        sheetNames: ["Input", "Output"],
        sheetIndex: 0,
        sheetName: "Input",
        columns: ["A", "B"],
        rows: [["x", "1"]],
        startRow: 0,
        nextRow: 1,
        totalRows: 1,
        totalColumns: 2,
        hasNext: false,
        truncated: false,
      })
      .mockResolvedValueOnce({
        sheetNames: ["Input", "Output"],
        sheetIndex: 1,
        sheetName: "Output",
        columns: ["A"],
        rows: [["done"]],
        startRow: 0,
        nextRow: 1,
        totalRows: 1,
        totalColumns: 1,
        hasNext: false,
        truncated: false,
      });
    const app = harness({ readWorkbookPreview });

    expect(await app.controller.openWorkbook(entry("/work/data.xlsx"))).toBe(true);
    const sessionId = app.fileWorkspace.registry.activeSessionId;
    expect(activePreviewRecord(app.previewWorkspace, sessionId)).toMatchObject({
      source: "workbook",
      sheetNames: ["Input", "Output"],
      sheetIndex: 0,
      rows: [["x", "1"]],
    });

    expect(await app.controller.selectSheet(1, sessionId)).toBe(true);
    expect(activePreviewRecord(app.previewWorkspace, sessionId)).toMatchObject({
      sheetIndex: 1,
      rows: [["done"]],
    });
    expect(readWorkbookPreview).toHaveBeenNthCalledWith(2, "conn-1", expect.objectContaining({
      sheetIndex: 1,
      startRow: 0,
    }));
  });

  it("loads a paged NumPy array without retaining raw bytes", async () => {
    const readNpyPreview = vi.fn()
      .mockResolvedValueOnce({
        dtype: "float32",
        shape: [4, 2],
        fortranOrder: false,
        dataOffset: 128,
        rowAxis: 0,
        columnAxis: 1,
        fixedIndices: [0, 0],
        columns: ["0", "1"],
        rows: [["1", "2"], ["3", "4"]],
        startRow: 0,
        nextRow: 2,
        totalRows: 4,
        totalColumns: 2,
        hasNext: true,
        truncated: false,
      })
      .mockResolvedValueOnce({
        dtype: "float32",
        shape: [4, 2],
        fortranOrder: false,
        dataOffset: 128,
        rowAxis: 0,
        columnAxis: 1,
        fixedIndices: [0, 0],
        columns: ["0", "1"],
        rows: [["5", "6"], ["7", "8"]],
        startRow: 2,
        nextRow: 4,
        totalRows: 4,
        totalColumns: 2,
        hasNext: false,
        truncated: false,
      });
    const app = harness({ readNpyPreview });

    expect(await app.controller.openArray(entry("/work/data.npy"))).toBe(true);
    const sessionId = app.fileWorkspace.registry.activeSessionId;
    expect(activePreviewRecord(app.previewWorkspace, sessionId)).toMatchObject({
      kind: "array",
      dtype: "float32",
      shape: [4, 2],
      rows: [["1", "2"], ["3", "4"]],
      nextRow: 2,
      hasMore: true,
    });

    expect(await app.controller.loadMore(sessionId)).toBe(true);
    expect(activePreviewRecord(app.previewWorkspace, sessionId)).toMatchObject({
      rows: [["1", "2"], ["3", "4"], ["5", "6"], ["7", "8"]],
      nextRow: 4,
      hasMore: false,
    });
    expect(readNpyPreview).toHaveBeenNthCalledWith(2, "conn-1", expect.objectContaining({
      startRow: 2,
      maxRows: 512,
      maxColumns: 256,
    }));
    expect(app.previewWorkspace).not.toHaveProperty("bytes");
  });

  it("opens a PyTorch checkpoint as metadata without retaining archive bytes", async () => {
    const app = harness();

    expect(await app.controller.openTorch(entry("/work/model.pt"))).toBe(true);

    const sessionId = app.fileWorkspace.registry.activeSessionId;
    expect(activePreviewRecord(app.previewWorkspace, sessionId)).toMatchObject({
      kind: "torch",
      phase: "ready",
      format: "torchZip",
      archiveRoot: "archive",
      storageCount: 1,
      hasDataPickle: true,
      valueNodes: expect.arrayContaining([expect.objectContaining({ kind: "dict" })]),
    });
    expect(app.readTorchPreview).toHaveBeenCalledWith("conn-1", expect.objectContaining({
      path: { raw: "/work/model.pt" },
      expectedSize: 8,
    }));
    expect(app.previewWorkspace).not.toHaveProperty("bytes");
  });

  it("loads the selected checkpoint tensor into a local detail view", async () => {
    const app = harness();
    await app.controller.openTorch(entry("/work/model.pt"));
    const sessionId = app.fileWorkspace.registry.activeSessionId;

    expect(await app.controller.selectTorchTensor(1, sessionId)).toBe(true);

    expect(activePreviewRecord(app.previewWorkspace, sessionId)).toMatchObject({
      kind: "torch",
      tensorView: {
        nodeId: 1,
        phase: "ready",
        rows: [["1", "2"], ["3", "4"]],
        nextRow: 2,
        hasMore: false,
      },
    });
    expect(app.readTorchTensorPreview).toHaveBeenCalledWith(
      "conn-1",
      expect.objectContaining({ nodeId: 1, rowAxis: 0, columnAxis: 1 }),
    );
  });

  it("appends checkpoint tensor pages without replacing existing rows", async () => {
    const readTorchTensorPreview = vi.fn(async (_connectionId, request) => request.startRow === 0
      ? {
          nodeId: 1,
          dtype: "float32",
          shape: [4, 2],
          rowAxis: 0,
          columnAxis: 1,
          fixedIndices: [0, 0],
          columns: ["0", "1"],
          rows: [["1", "2"], ["3", "4"]],
          startRow: 0,
          nextRow: 2,
          totalRows: 4,
          totalColumns: 2,
          hasNext: true,
          truncated: false,
        }
      : {
          nodeId: 1,
          dtype: "float32",
          shape: [4, 2],
          rowAxis: 0,
          columnAxis: 1,
          fixedIndices: [0, 0],
          columns: ["0", "1"],
          rows: [["5", "6"], ["7", "8"]],
          startRow: 2,
          nextRow: 4,
          totalRows: 4,
          totalColumns: 2,
          hasNext: false,
          truncated: false,
        });
    const app = harness({ readTorchTensorPreview });
    await app.controller.openTorch(entry("/work/model.pt"));
    const sessionId = app.fileWorkspace.registry.activeSessionId;

    expect(await app.controller.selectTorchTensor(1, sessionId)).toBe(true);
    expect(await app.controller.loadMoreTorchTensor(sessionId)).toBe(true);

    expect(activePreviewRecord(app.previewWorkspace, sessionId)).toMatchObject({
      phase: "ready",
      tensorView: {
        rows: [["1", "2"], ["3", "4"], ["5", "6"], ["7", "8"]],
        nextRow: 4,
        hasMore: false,
      },
    });
    expect(readTorchTensorPreview).toHaveBeenNthCalledWith(
      2,
      "conn-1",
      expect.objectContaining({ startRow: 2 }),
    );
  });

  it("drops a late tensor page after the display axes change", async () => {
    const first = deferred<RemoteTorchTensorPreviewResult>();
    const readTorchTensorPreview = vi.fn(async (_connectionId, request) => {
      if (request.rowAxis === 0) return first.promise;
      return {
        nodeId: 1,
        dtype: "float32",
        shape: [2, 2],
        rowAxis: 1,
        columnAxis: 0,
        fixedIndices: [0, 0],
        columns: ["0", "1"],
        rows: [["1", "3"], ["2", "4"]],
        startRow: 0,
        nextRow: 2,
        totalRows: 2,
        totalColumns: 2,
        hasNext: false,
        truncated: false,
      } satisfies RemoteTorchTensorPreviewResult;
    });
    const app = harness({ readTorchTensorPreview });
    await app.controller.openTorch(entry("/work/model.pt"));
    const sessionId = app.fileWorkspace.registry.activeSessionId;

    const initial = app.controller.selectTorchTensor(1, sessionId);
    await Promise.resolve();
    expect(await app.controller.selectTorchTensorAxes(1, 1, 0, [0, 0], sessionId)).toBe(true);
    first.resolve({
      nodeId: 1,
      dtype: "float32",
      shape: [2, 2],
      rowAxis: 0,
      columnAxis: 1,
      fixedIndices: [0, 0],
      columns: ["0", "1"],
      rows: [["late", "late"]],
      startRow: 0,
      nextRow: 1,
      totalRows: 2,
      totalColumns: 2,
      hasNext: true,
      truncated: false,
    });

    expect(await initial).toBe(false);
    expect(activePreviewRecord(app.previewWorkspace, sessionId)).toMatchObject({
      phase: "ready",
      tensorView: {
        phase: "ready",
        rowAxis: 1,
        columnAxis: 0,
        rows: [["1", "3"], ["2", "4"]],
      },
    });
  });

  it("keeps checkpoint metadata usable when tensor decoding fails", async () => {
    const app = harness({
      readTorchTensorPreview: vi.fn(async () => {
        throw new Error("compressed tensor storage is unsupported");
      }),
    });
    await app.controller.openTorch(entry("/work/model.pt"));
    const sessionId = app.fileWorkspace.registry.activeSessionId;

    expect(await app.controller.selectTorchTensor(1, sessionId)).toBe(false);
    expect(activePreviewRecord(app.previewWorkspace, sessionId)).toMatchObject({
      kind: "torch",
      phase: "ready",
      tensorView: {
        phase: "failed",
        error: "compressed tensor storage is unsupported",
      },
    });
  });

  it("keeps an inspector error when a checkpoint candidate is not a supported archive", async () => {
    const app = harness({
      readTorchPreview: vi.fn(async () => {
        throw new Error("PyTorch preview failed: legacy pickle cannot be decoded");
      }),
    });

    expect(await app.controller.openTorch(entry("/work/model.bin"))).toBe(false);

    const sessionId = app.fileWorkspace.registry.activeSessionId;
    expect(activePreviewRecord(app.previewWorkspace, sessionId)).toMatchObject({
      kind: "torch",
      phase: "failed",
      error: "PyTorch preview failed: legacy pickle cannot be decoded",
    });
  });

  it("drops late snapshot results after the preview session is removed", async () => {
    const pending = deferred<Uint8Array>();
    const app = harness({ readRemoteSnapshot: async () => pending.promise });
    const opening = app.controller.openImage(entry());
    await Promise.resolve();
    await Promise.resolve();
    const sessionId = app.fileWorkspace.registry.activeSessionId;

    app.controller.removeSessions([sessionId]);
    pending.resolve(new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));

    expect(await opening).toBe(false);
    expect(activePreviewRecord(app.previewWorkspace, sessionId)).toBeNull();
    expect(app.createObjectUrl).not.toHaveBeenCalled();
  });

  it("updates preview paths when a file or parent directory is renamed", async () => {
    const app = harness();
    await app.controller.openImage(entry("/work/project/chart.png"));
    const sessionId = app.fileWorkspace.registry.activeSessionId;

    expect(app.controller.renamePath("/work/project", "/work/renamed")).toBe(true);
    expect(activePreviewRecord(app.previewWorkspace, sessionId)).toMatchObject({
      path: "/work/renamed/chart.png",
    });
    expect(app.controller.renamePath("/work/unused", "/work/noop")).toBe(false);
  });

  it("does not reload while a connection-bound operation is busy", async () => {
    const app = harness({
      getConnection: () => ({ connectionId: "conn-1", busy: true }),
    });

    expect(await app.controller.reload()).toBe(false);
    expect(app.statPath).not.toHaveBeenCalled();
    expect(app.statuses).toContain("Busy");
  });

  it("revokes object URLs when previews are reset", async () => {
    const app = harness();
    await app.controller.openImage(entry());

    app.controller.reset();

    expect(app.revokeObjectUrl).toHaveBeenCalledWith("blob:image-1");
    expect(app.previewWorkspace.recordsBySessionId).toEqual({});
  });
});
