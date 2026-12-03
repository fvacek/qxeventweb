import { describe, expect, it } from "vitest";
import { freeStartSlots, parseClassDefs } from "./classDef";

describe("parseClassDefs", () => {
  it("reads the class start definitions regardless of column name casing", () => {
    const result = {
      fields: [{ name: "id" }, { name: "name" }, { name: "startTimeMin" }, { name: "startIntervalMin" }, { name: "mapCount" }],
      rows: [[7, "H21", 10, 2, 30]],
    } as never;
    expect(parseClassDefs(result)).toEqual([{ id: 7, name: "H21", start: 10, interval: 2, mapCount: 30 }]);
  });
});

describe("freeStartSlots", () => {
  const classDef = { id: 7, name: "H21", start: 10, interval: 2, mapCount: 4 };
  const MIN = 60 * 1000;

  it("offers the slots not taken", () => {
    expect(freeStartSlots(classDef, [12 * MIN, 13 * MIN, undefined])).toEqual([10 * MIN, 14 * MIN, 16 * MIN]);
  });

  it("offers nothing without a start interval", () => {
    expect(freeStartSlots({ ...classDef, interval: 0 }, [])).toEqual([]);
  });
});
