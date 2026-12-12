import { describe, expect, test } from "vitest";
import { moveId } from "./reorder.js";

describe("moveId", () => {
  test("dropping on a later item moves the dragged id into that slot", () => {
    expect(moveId(["a", "b", "c", "d"], "a", "c")).toEqual(["b", "c", "a", "d"]);
  });

  test("dropping on an earlier item moves the dragged id into that slot", () => {
    expect(moveId(["a", "b", "c", "d"], "d", "b")).toEqual(["a", "d", "b", "c"]);
  });

  test("dropping on the neighbour swaps the two", () => {
    expect(moveId(["a", "b", "c"], "b", "c")).toEqual(["a", "c", "b"]);
  });

  test("dropping an item on itself changes nothing", () => {
    expect(moveId(["a", "b", "c"], "b", "b")).toEqual(["a", "b", "c"]);
  });

  test("an id that is not in the list changes nothing", () => {
    expect(moveId(["a", "b", "c"], "x", "b")).toEqual(["a", "b", "c"]);
    expect(moveId(["a", "b", "c"], "a", "x")).toEqual(["a", "b", "c"]);
  });

  test("it returns a new array and leaves the input alone", () => {
    const input = ["a", "b", "c"];
    const out = moveId(input, "a", "c");
    expect(input).toEqual(["a", "b", "c"]);
    expect(out).not.toBe(input);
  });
});
