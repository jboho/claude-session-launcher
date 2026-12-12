import { describe, expect, test } from "vitest";
import { PRESET_DRAG_TYPE, shouldBlockDrop } from "./drag-drop.js";

describe("shouldBlockDrop", () => {
  test("a preset drag is never blocked, over a tile or over a text field", () => {
    expect(shouldBlockDrop([PRESET_DRAG_TYPE], false)).toBe(false);
    expect(shouldBlockDrop([PRESET_DRAG_TYPE], true)).toBe(false);
  });

  test("a file dragged in is blocked, even over a text field", () => {
    expect(shouldBlockDrop(["Files"], false)).toBe(true);
    expect(shouldBlockDrop(["Files"], true)).toBe(true);
  });

  test("a link dragged in is blocked, even over a text field", () => {
    expect(shouldBlockDrop(["text/uri-list", "text/plain"], false)).toBe(true);
    expect(shouldBlockDrop(["text/uri-list", "text/plain"], true)).toBe(true);
  });

  test("plain text is blocked on the panel, because WebKit loads a dropped http(s) string as a link", () => {
    expect(shouldBlockDrop(["text/plain"], false)).toBe(true);
    expect(shouldBlockDrop(["text/plain", "text/html"], false)).toBe(true);
  });

  test("plain text over a text field is allowed, so it can still be dropped into the field", () => {
    expect(shouldBlockDrop(["text/plain"], true)).toBe(false);
    expect(shouldBlockDrop(["text/plain", "text/html"], true)).toBe(false);
  });

  test("a drag with no known type is blocked, even over a text field", () => {
    expect(shouldBlockDrop([], false)).toBe(true);
    expect(shouldBlockDrop([], true)).toBe(true);
  });

  test("a drag with no plain text is blocked over a text field", () => {
    expect(shouldBlockDrop(["text/html"], true)).toBe(true);
    expect(shouldBlockDrop(["application/x-other"], true)).toBe(true);
  });
});
