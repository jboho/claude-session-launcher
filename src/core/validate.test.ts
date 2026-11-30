import { describe, expect, test } from "vitest";
import { validatePreset, isValidModelValue, MODEL_VALUE_RULE } from "./validate.js";
import { emptyPreset } from "./types.js";

const preset = (over = {}) => ({ ...emptyPreset(), ...over });

describe("validatePreset", () => {
  test("blank name is invalid", () => {
    const r = validatePreset(preset({ name: "   " }));
    expect(r.valid).toBe(false);
    expect(r.errors).toContain("Name is required.");
  });

  test("named preset with empty dials is valid", () => {
    expect(validatePreset(preset({ name: "Plain" })).valid).toBe(true);
  });

  test("unknown mode is rejected", () => {
    const r = validatePreset(preset({ name: "x", mode: "nope" }));
    expect(r.valid).toBe(false);
    expect(r.errors.some((e) => e.includes("mode"))).toBe(true);
  });

  test("unknown effort is rejected", () => {
    const r = validatePreset(preset({ name: "x", effort: "turbo" }));
    expect(r.valid).toBe(false);
    expect(r.errors.some((e) => e.includes("effort"))).toBe(true);
  });

  test("known dial values pass", () => {
    expect(validatePreset(preset({ name: "x", model: "opus", mode: "auto", effort: "high" })).valid).toBe(true);
  });

  test("dontAsk is now a known mode", () => {
    expect(validatePreset(preset({ name: "x", mode: "dontAsk" })).valid).toBe(true);
  });

  test("output style must stay within the JSON-safe charset", () => {
    expect(validatePreset(preset({ name: "x", outputStyle: "My Style-1" })).valid).toBe(true);
    expect(validatePreset(preset({ name: "x", outputStyle: 'a"}; rm -rf /' })).valid).toBe(false);
  });

  test("thinking budget must be digits only", () => {
    expect(validatePreset(preset({ name: "x", thinkingBudget: "0" })).valid).toBe(true);
    expect(validatePreset(preset({ name: "x", thinkingBudget: "1k" })).valid).toBe(false);
  });
});

describe("isValidModelValue", () => {
  test("accepts aliases, dated ids, and bracket context-variants", () => {
    expect(isValidModelValue("opus")).toBe(true);
    expect(isValidModelValue("claude-sonnet-4-5-20250929")).toBe(true);
    expect(isValidModelValue("fable")).toBe(true);
    expect(isValidModelValue("claude-opus-4-8[1m]")).toBe(true); // 1M context variant
    expect(isValidModelValue("  opus  ")).toBe(true); // trimmed before validating
  });
  test("rejects empty and shell-metacharacter values", () => {
    expect(isValidModelValue("")).toBe(false);
    expect(isValidModelValue("   ")).toBe(false);
    expect(isValidModelValue("opus; rm -rf ~")).toBe(false);
    expect(isValidModelValue("-rf")).toBe(false); // would reach the CLI as a flag, not a value
    expect(isValidModelValue("--dangerously-skip-permissions")).toBe(false);
    expect(isValidModelValue("opus$(whoami)")).toBe(false);
    // Bare chars trail a metachar — anchoring at BOTH ends must reject this.
    expect(isValidModelValue("evil opus")).toBe(false);
  });
  test("the rule accepts every ASCII letter and digit the message names, and no other letter or digit", () => {
    expect(MODEL_VALUE_RULE).toContain("A-Z a-z 0-9");
    // Filtering instead of asserting per character makes a failure name the characters.
    const alphanumerics = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789";
    expect([...alphanumerics].filter((c) => !isValidModelValue(c))).toEqual([]);
    // Accented, Greek, Arabic-Indic digit, CJK, and the Kelvin sign (U+212A, which looks like K).
    expect([..."èΩ٣日K"].filter((c) => isValidModelValue(`a${c}a`))).toEqual([]);
  });
  test("the error message lists exactly the punctuation the rule accepts", () => {
    // The Settings toast shows MODEL_VALUE_RULE; probing the regex keeps the message in step with it.
    // Each accepted character is its own word in the message. The probe covers every non-alphanumeric
    // ASCII character, control characters included, in the middle of the value: isValidModelValue trims
    // whitespace at either end, and a leading dash is barred.
    const ascii = Array.from({ length: 128 }, (_, i) => String.fromCharCode(i));
    const accepted = ascii.filter((c) => !/[A-Za-z0-9]/.test(c) && isValidModelValue(`a${c}a`));
    const listed = MODEL_VALUE_RULE.split(/\s+/).filter((w) => w.length === 1 && !/[A-Za-z0-9]/.test(w));
    expect(listed.sort()).toEqual(accepted.sort());
  });
  test("the error message states the leading-dash and empty-value rules", () => {
    // The wording of both sentences is pinned on purpose: dropping either should fail here.
    expect(MODEL_VALUE_RULE).toContain("No leading dash");
    expect(isValidModelValue("-a")).toBe(false);
    // Position matters only for a dash in first place; every listed character is fine last.
    expect([..."._[]"].filter((c) => !isValidModelValue(`${c}a`))).toEqual([]);
    expect([..."-._[]"].filter((c) => !isValidModelValue(`a${c}`))).toEqual([]);
    expect(MODEL_VALUE_RULE).toContain("Not empty");
    expect(isValidModelValue("")).toBe(false);
  });
});
