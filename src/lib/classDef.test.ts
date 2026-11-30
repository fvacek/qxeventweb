import { describe, expect, it } from "vitest";
import { parseClassDefs } from "./classDef";

describe("parseClassDefs", () => {
  it("reads the class start definitions regardless of column name casing", () => {
    const result = {
      fields: [{ name: "id" }, { name: "name" }, { name: "startTimeMin" }, { name: "startIntervalMin" }, { name: "mapCount" }],
      rows: [[7, "H21", 10, 2, 30]],
    } as never;
    expect(parseClassDefs(result)).toEqual([{ id: 7, name: "H21", start: 10, interval: 2, mapCount: 30 }]);
  });
});
