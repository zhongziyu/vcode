import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

describe("App reactive markup", () => {
  it("does not call no-argument state helpers from markup", () => {
    const source = readFileSync(new URL("../../App.svelte", import.meta.url), "utf8");
    const markup = source.split("</script>")[1] ?? "";

    expect(markup.match(/\{[A-Za-z_$][\w$]*\(\)\}/g)).toBeNull();
  });
});
