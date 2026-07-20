import { describe, expect, it } from "vitest";
import {
  clearEditorLiveText,
  createEditorLiveTextState,
  getEditorLiveText,
  retainEditorLiveText,
  setEditorLiveText,
} from "./editorLiveText";

describe("editorLiveText", () => {
  it("returns fallback text until a session has live text", () => {
    const state = createEditorLiveTextState();

    expect(getEditorLiveText(state, "", "baseline\n")).toBe("baseline\n");
    expect(getEditorLiveText(state, "session-1", "baseline\n")).toBe("baseline\n");
  });

  it("stores and replaces text per session id", () => {
    let state = createEditorLiveTextState();

    state = setEditorLiveText(state, "session-1", "draft a\n");
    state = setEditorLiveText(state, "session-2", "draft b\n");

    expect(getEditorLiveText(state, "session-1", "baseline\n")).toBe("draft a\n");
    expect(getEditorLiveText(state, "session-2", "baseline\n")).toBe("draft b\n");

    state = setEditorLiveText(state, "session-1", "new draft a\n");

    expect(getEditorLiveText(state, "session-1", "baseline\n")).toBe("new draft a\n");
    expect(getEditorLiveText(state, "session-2", "baseline\n")).toBe("draft b\n");
  });

  it("ignores empty session ids", () => {
    const state = createEditorLiveTextState();

    expect(setEditorLiveText(state, "", "draft\n")).toBe(state);
    expect(clearEditorLiveText(state, "")).toBe(state);
  });

  it("clears one session without touching other sessions", () => {
    let state = createEditorLiveTextState();
    state = setEditorLiveText(state, "session-1", "draft a\n");
    state = setEditorLiveText(state, "session-2", "draft b\n");

    state = clearEditorLiveText(state, "session-1");

    expect(getEditorLiveText(state, "session-1", "baseline\n")).toBe("baseline\n");
    expect(getEditorLiveText(state, "session-2", "baseline\n")).toBe("draft b\n");
  });

  it("retains text only for live session ids", () => {
    let state = createEditorLiveTextState();
    state = setEditorLiveText(state, "session-1", "draft a\n");
    state = setEditorLiveText(state, "session-2", "draft b\n");
    state = setEditorLiveText(state, "session-3", "draft c\n");

    state = retainEditorLiveText(state, ["session-2", "session-3"]);

    expect(state.textBySessionId).toEqual({
      "session-2": "draft b\n",
      "session-3": "draft c\n",
    });
  });
});
