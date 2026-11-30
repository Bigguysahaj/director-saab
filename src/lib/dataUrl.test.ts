// @vitest-environment node
import { describe, expect, it } from "vitest";
import { contentType, parseDataUrl } from "./dataUrl";

describe("parseDataUrl", () => {
  it("parses a plain base64 data URL", () => {
    const parsed = parseDataUrl("data:image/png;base64,cGhvdG8=", "jpg");
    expect(parsed).toMatchObject({ mime: "image/png", ext: "png" });
    expect(parsed?.buffer.toString()).toBe("photo");
  });

  it("accepts extra parameters before base64", () => {
    expect(parseDataUrl("data:image/png;name=a.png;base64,cGhvdG8=", "jpg")).toMatchObject({ mime: "image/png", ext: "png" });
  });

  it("unknown MIME uses the caller's fallback", () => {
    const url = "data:application/x-foo;base64,cGhvdG8=";
    expect(parseDataUrl(url, "jpg")?.ext).toBe("jpg");
    expect(parseDataUrl(url, "bin")?.ext).toBe("bin");
  });

  it("rejects a non-data URL", () => {
    expect(parseDataUrl("https://example.com/a.png", "jpg")).toBeNull();
  });

  it("rejects a data URL that is not base64", () => {
    expect(parseDataUrl("data:image/png,cGhvdG8=", "jpg")).toBeNull();
    expect(parseDataUrl("data:image/png;base64", "jpg")).toBeNull();
  });

  it("decodes base64 that contains whitespace", () => {
    expect(parseDataUrl("data:image/png;base64,cGhv dG8=", "jpg")?.buffer.toString()).toBe("photo");
  });

  it("keeps the extension the hosted reference URL will be named with", () => {
    expect(parseDataUrl("data:audio/mpeg;base64,QQ==", "bin")).toMatchObject({ mime: "audio/mpeg", ext: "mp3" });
    expect(parseDataUrl("data:video/quicktime;base64,QQ==", "bin")).toMatchObject({ mime: "video/quicktime", ext: "mov" });
    expect(parseDataUrl("data:image/gif;base64,QQ==", "jpg")).toMatchObject({ mime: "image/gif", ext: "gif" });
    expect(parseDataUrl("data:image/webp;base64,QQ==", "jpg")).toMatchObject({ mime: "image/webp", ext: "webp" });
  });
});

describe("contentType", () => {
  it("maps an extension to its content type", () => {
    expect(contentType("png")).toBe("image/png");
    expect(contentType("a.jpeg")).toBe("image/jpeg");
    expect(contentType("mp4")).toBe("video/mp4");
    expect(contentType("xyz")).toBe("application/octet-stream");
  });
});
