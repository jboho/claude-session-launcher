import { describe, expect, test } from "vitest";
import { launchFailureMessage, LAUNCH_ERROR_MAX } from "./launch-error.js";

describe("launchFailureMessage", () => {
  test("shows the string the Rust command rejected with", () => {
    const rust = `Unsafe model value: "-rf" — only ASCII letters, digits, '.', '-', '_', '[', ']' are allowed, and the value must not start with '-'.`;
    expect(launchFailureMessage(rust)).toBe(`Launch failed: ${rust}`);
  });
  test("uses an Error's message", () => {
    expect(launchFailureMessage(new Error("bridge down"))).toBe("Launch failed: bridge down");
  });
  test("collapses the newlines of a multi-line stderr into one line", () => {
    expect(launchFailureMessage("osascript: line one\n  line two\n")).toBe("Launch failed: osascript: line one line two");
  });
  test("falls back to a plain line when there is no usable text", () => {
    for (const v of ["", "   \n", undefined, null, 42, {}]) {
      expect(launchFailureMessage(v)).toBe("Launch failed");
    }
  });
  test("clips a long reason to the limit, ending in an ellipsis", () => {
    const out = launchFailureMessage("x".repeat(LAUNCH_ERROR_MAX * 3));
    expect(out).toBe(`Launch failed: ${"x".repeat(LAUNCH_ERROR_MAX - 1)}…`);
  });
  test("never splits a character made of two UTF-16 units when clipping", () => {
    const out = launchFailureMessage("😀".repeat(LAUNCH_ERROR_MAX * 2));
    expect(out).toBe(`Launch failed: ${"😀".repeat(LAUNCH_ERROR_MAX - 1)}…`);
  });
  test("uses the caller's prefix, for the text and for the fallback", () => {
    expect(launchFailureMessage("osascript: not authorized", "Couldn't open the terminal")).toBe(
      "Couldn't open the terminal: osascript: not authorized",
    );
    expect(launchFailureMessage(undefined, "Couldn't open the terminal")).toBe("Couldn't open the terminal");
  });
  test("leaves a reason of exactly the limit untouched", () => {
    const exact = "y".repeat(LAUNCH_ERROR_MAX);
    expect(launchFailureMessage(exact)).toBe(`Launch failed: ${exact}`);
  });
});
