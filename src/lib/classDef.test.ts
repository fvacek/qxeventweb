import { describe, expect, it } from "vitest";
import { freeStartSlots, parseClassDefs } from "./classDef";

describe("parseClassDefs", () => {
  it("reads the class start definitions regardless of column name casing", () => {
    const result = {
      fields: [{ name: "id" }, { name: "name" }, { name: "startTimeMin" }, { name: "startIntervalMin" }, { name: "lastStartTimeMin" }, { name: "mapCount" }],
      rows: [[7, "H21", 10, 2, 60, 30], [8, "H35", 10, 2, null, null]],
    } as never;
    expect(parseClassDefs(result)).toEqual([
      { id: 7, name: "H21", start: 10, interval: 2, lastStart: 60, mapCount: 30 },
      { id: 8, name: "H35", start: 10, interval: 2, lastStart: 0, mapCount: 0 },
    ]);
  });
});

describe("freeStartSlots", () => {
  const classDef = { id: 7, name: "H21", start: 10, interval: 2, lastStart: 12, mapCount: 4 };
  const MIN = 60 * 1000;

  it("offers the slots not taken", () => {
    expect(freeStartSlots(classDef, [12 * MIN, 13 * MIN, undefined])).toEqual([10 * MIN, 14 * MIN, 16 * MIN]);
  });

  it("offers the slots up to the last drawn one when the map count is not set", () => {
    expect(freeStartSlots({ ...classDef, lastStart: 16, mapCount: 0 }, [12 * MIN])).toEqual([10 * MIN, 14 * MIN, 16 * MIN]);
  });

  it("offers nothing when neither the map count is set nor the class drawn", () => {
    expect(freeStartSlots({ ...classDef, start: 0, lastStart: 0, mapCount: 0 }, [])).toEqual([]);
  });

  it("offers nothing without a start interval", () => {
    expect(freeStartSlots({ ...classDef, interval: 0 }, [])).toEqual([]);
  });
});
