import { languageIdFromPath } from "./editorDocumentModel";

export type MonacoWorkerKind = "css" | "editor" | "html" | "json" | "typescript";

export type MonacoLanguageContribution =
  | "cssDefinition"
  | "cssFeature"
  | "htmlDefinition"
  | "htmlFeature"
  | "javascriptDefinition"
  | "jsonFeature"
  | "markdownDefinition"
  | "pythonDefinition"
  | "rustDefinition"
  | "shellDefinition"
  | "typescriptDefinition"
  | "typescriptFeature"
  | "yamlDefinition";

export function monacoWorkerKindForLabel(label: string): MonacoWorkerKind {
  switch (label) {
    case "css":
    case "scss":
    case "less":
      return "css";
    case "html":
    case "handlebars":
    case "razor":
      return "html";
    case "json":
      return "json";
    case "javascript":
    case "typescript":
      return "typescript";
    default:
      return "editor";
  }
}

export function monacoLanguageContributionsForLanguage(
  languageId: string,
): MonacoLanguageContribution[] {
  switch (languageId) {
    case "css":
      return ["cssDefinition", "cssFeature"];
    case "html":
      return ["htmlDefinition", "htmlFeature"];
    case "javascript":
      return ["javascriptDefinition", "typescriptFeature"];
    case "json":
      return ["jsonFeature"];
    case "markdown":
      return ["markdownDefinition"];
    case "python":
      return ["pythonDefinition"];
    case "rust":
      return ["rustDefinition"];
    case "shell":
      return ["shellDefinition"];
    case "typescript":
      return ["typescriptDefinition", "typescriptFeature"];
    case "yaml":
      return ["yamlDefinition"];
    default:
      return [];
  }
}

export function monacoLanguageContributionsForPath(path: string) {
  return monacoLanguageContributionsForLanguage(languageIdFromPath(path));
}
