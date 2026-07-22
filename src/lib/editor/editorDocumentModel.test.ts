import { describe, expect, it } from "vitest";
import {
  activateEditorDocument,
  createEditorDocumentModelState,
  editorDocumentKey,
  languageIdFromPath,
  rememberEditorDocumentViewState,
  retainEditorDocuments,
  retainedEditorDocumentKeys,
} from "./editorDocumentModel";

describe("editorDocumentModel", () => {
  it("uses the session document key before falling back to path", () => {
    expect(editorDocumentKey("session-1", "/tmp/app.py")).toBe("session-1");
    expect(editorDocumentKey("", "/tmp/app.py")).toBe("/tmp/app.py");
    expect(editorDocumentKey("", "")).toBe("empty");
  });

  it("recognizes language ids used by the Monaco editor", () => {
    expect(languageIdFromPath("/tmp/app.py")).toBe("python");
    expect(languageIdFromPath("/tmp/config.yaml")).toBe("yaml");
    expect(languageIdFromPath("/tmp/config.yml")).toBe("yaml");
    expect(languageIdFromPath("/tmp/run.sh")).toBe("shell");
    expect(languageIdFromPath("/tmp/app.tsx")).toBe("typescript");
    expect(languageIdFromPath("/tmp/README.md")).toBe("markdown");
    expect(languageIdFromPath("/tmp/file.unknown")).toBe("plaintext");
  });

  it("tracks creation, tab switches, path changes, and version changes", () => {
    let state = createEditorDocumentModelState();

    const created = activateEditorDocument(state, {
      documentKey: "session-1",
      path: "/tmp/a.py",
      documentVersion: 1,
    });
    state = created.state;

    const same = activateEditorDocument(state, {
      documentKey: "session-1",
      path: "/tmp/a.py",
      documentVersion: 1,
    });
    state = same.state;

    const renamed = activateEditorDocument(state, {
      documentKey: "session-1",
      path: "/tmp/a.sh",
      documentVersion: 1,
    });
    state = renamed.state;

    const reloaded = activateEditorDocument(state, {
      documentKey: "session-1",
      path: "/tmp/a.sh",
      documentVersion: 2,
    });
    state = reloaded.state;

    const second = activateEditorDocument(state, {
      documentKey: "session-2",
      path: "/tmp/b.py",
      documentVersion: 1,
    });

    expect(created).toMatchObject({
      key: "session-1",
      created: true,
      switched: true,
      pathChanged: false,
      versionChanged: false,
    });
    expect(same).toMatchObject({
      created: false,
      switched: false,
      pathChanged: false,
      versionChanged: false,
    });
    expect(renamed).toMatchObject({
      created: false,
      switched: false,
      pathChanged: true,
      versionChanged: false,
    });
    expect(reloaded).toMatchObject({
      created: false,
      switched: false,
      pathChanged: false,
      versionChanged: true,
    });
    expect(second).toMatchObject({
      key: "session-2",
      created: true,
      switched: true,
    });
  });

  it("stores view state by document key", () => {
    let state = createEditorDocumentModelState<{ lineNumber: number }>();
    state = activateEditorDocument(state, {
      documentKey: "session-1",
      path: "/tmp/a.py",
      documentVersion: 1,
    }).state;

    state = rememberEditorDocumentViewState(state, "session-1", { lineNumber: 12 });

    expect(state.documentsByKey["session-1"].viewState).toEqual({ lineNumber: 12 });
  });

  it("retains open editor sessions and the active empty document", () => {
    let state = createEditorDocumentModelState();
    state = activateEditorDocument(state, {
      documentKey: "session-1",
      path: "/tmp/a.py",
      documentVersion: 1,
    }).state;
    state = activateEditorDocument(state, {
      documentKey: "session-2",
      path: "/tmp/b.py",
      documentVersion: 1,
    }).state;

    const retained = retainedEditorDocumentKeys(["session-2"], "empty");
    state = retainEditorDocuments(state, retained);

    expect([...retained]).toEqual(["session-2", "empty"]);
    expect(Object.keys(state.documentsByKey)).toEqual(["session-2"]);
    expect(state.activeKey).toBe("session-2");
  });

  it("clears an active key that is no longer retained", () => {
    const state = retainEditorDocuments(
      {
        activeKey: "session-1",
        documentsByKey: {},
      },
      new Set(["session-2"]),
    );

    expect(state.activeKey).toBe("");
  });
});
