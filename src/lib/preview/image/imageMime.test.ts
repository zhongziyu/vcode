import { describe, expect, it } from "vitest";
import { detectImageMimeType } from "./imageMime";

describe("detectImageMimeType", () => {
  it("recognizes supported image signatures", () => {
    expect(detectImageMimeType(new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))).toBe("image/png");
    expect(detectImageMimeType(new Uint8Array([0xff, 0xd8, 0xff, 0xe0]))).toBe("image/jpeg");
    expect(detectImageMimeType(new TextEncoder().encode("GIF89a"))).toBe("image/gif");
    expect(detectImageMimeType(new TextEncoder().encode("RIFF1234WEBP"))).toBe("image/webp");
  });

  it("does not trust an unsupported or truncated payload", () => {
    expect(detectImageMimeType(new TextEncoder().encode("<svg></svg>"))).toBeNull();
    expect(detectImageMimeType(new Uint8Array([0x89, 0x50]))).toBeNull();
  });
});
