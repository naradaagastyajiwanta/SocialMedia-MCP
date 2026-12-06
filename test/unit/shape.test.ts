import { describe, expect, it } from "vitest";
import { describeShape } from "../../src/core/shape.js";

describe("describeShape", () => {
  it("shows names and types, never values", () => {
    const out = describeShape({
      data: [{ access_token: "SECRET-TOKEN", user_id: 12345, name: "Private Person" }, { x: 1 }],
      ok: true,
      n: null,
    });
    expect(out).toBe("{data: [{access_token: string, user_id: number, name: string}, …], ok: boolean, n: null}");
    for (const leak of ["SECRET-TOKEN", "12345", "Private Person"]) expect(out).not.toContain(leak);
  });

  it("handles primitives, empty arrays and limits depth and width", () => {
    expect(describeShape("x")).toBe("string");
    expect(describeShape([])).toBe("[]");
    expect(describeShape({ a: { b: { c: { d: { e: 1 } } } } })).toBe("{a: {b: {c: {d: {…}}}}}");
    expect(
      describeShape(Object.fromEntries(Array.from({ length: 30 }, (_, i) => [`k${i}`, 1]))).split(","),
    ).toHaveLength(20);
  });
});
