import { describe, expect, it } from "vitest";
import { formatBytes, formatMetadataTime } from "./format";

describe("format", () => {
  it("formats byte counts with binary units", () => {
    expect(formatBytes(0)).toBe("0 B");
    expect(formatBytes(1023)).toBe("1023 B");
    expect(formatBytes(1024)).toBe("1.0 KiB");
    expect(formatBytes(1024 * 1024)).toBe("1.00 MiB");
  });

  it("formats metadata timestamps", () => {
    const mtimeMs = Date.UTC(2026, 0, 2, 3, 4, 5);

    expect(formatMetadataTime(null)).toBe("unknown");
    expect(formatMetadataTime(mtimeMs)).toBe(new Date(mtimeMs).toLocaleString());
  });
});
