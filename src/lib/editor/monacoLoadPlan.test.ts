import { describe, expect, it } from "vitest";
import {
  monacoLanguageContributionsForLanguage,
  monacoLanguageContributionsForPath,
  monacoWorkerKindForLabel,
} from "./monacoLoadPlan";

describe("monacoLoadPlan", () => {
  it("loads the TypeScript worker only for JavaScript and TypeScript labels", () => {
    expect(monacoWorkerKindForLabel("javascript")).toBe("typescript");
    expect(monacoWorkerKindForLabel("typescript")).toBe("typescript");
    expect(monacoWorkerKindForLabel("python")).toBe("editor");
    expect(monacoWorkerKindForLabel("yaml")).toBe("editor");
    expect(monacoWorkerKindForLabel("shell")).toBe("editor");
  });

  it("maps feature-backed languages to the matching worker kind", () => {
    expect(monacoWorkerKindForLabel("json")).toBe("json");
    expect(monacoWorkerKindForLabel("css")).toBe("css");
    expect(monacoWorkerKindForLabel("scss")).toBe("css");
    expect(monacoWorkerKindForLabel("html")).toBe("html");
  });

  it("plans only tokenizer definitions for lightweight languages", () => {
    expect(monacoLanguageContributionsForPath("/tmp/app.py")).toEqual([
      "pythonDefinition",
    ]);
    expect(monacoLanguageContributionsForPath("/tmp/config.yaml")).toEqual([
      "yamlDefinition",
    ]);
    expect(monacoLanguageContributionsForPath("/tmp/run.sh")).toEqual([
      "shellDefinition",
    ]);
    expect(monacoLanguageContributionsForPath("/tmp/lib.rs")).toEqual([
      "rustDefinition",
    ]);
  });

  it("plans worker-backed features only for languages that need them", () => {
    expect(monacoLanguageContributionsForLanguage("json")).toEqual([
      "jsonFeature",
    ]);
    expect(monacoLanguageContributionsForLanguage("css")).toEqual([
      "cssDefinition",
      "cssFeature",
    ]);
    expect(monacoLanguageContributionsForLanguage("html")).toEqual([
      "htmlDefinition",
      "htmlFeature",
    ]);
    expect(monacoLanguageContributionsForLanguage("typescript")).toEqual([
      "typescriptDefinition",
      "typescriptFeature",
    ]);
    expect(monacoLanguageContributionsForLanguage("javascript")).toEqual([
      "javascriptDefinition",
      "typescriptFeature",
    ]);
  });

  it("does not plan dynamic language imports for plaintext", () => {
    expect(monacoLanguageContributionsForLanguage("plaintext")).toEqual([]);
    expect(monacoLanguageContributionsForPath("/tmp/app.log")).toEqual([]);
  });
});
