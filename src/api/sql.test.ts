import { describe, expect, it } from "vitest";
import { classRunsQuery, classesQuery, competitorRunIdsQuery, lateEntriesQuery, registrationQuery, resultsQuery, runsQuery, sqlQuotedString } from "./sql";

describe("sqlQuotedString", () => {
  it("doubles single quotes", () => {
    expect(sqlQuotedString("O'Brien")).toBe("'O''Brien'");
  });
});

describe("queries", () => {
  it("quote the interpolated strings", () => {
    expect(registrationQuery("ABC'1")).toContain("registrations.registration = 'ABC''1'");
  });

  it("reject a non-integer stage", () => {
    expect(() => classesQuery(1.5)).toThrow();
    expect(() => runsQuery(1, NaN)).toThrow();
  });

  it("filter runs by class id", () => {
    for (const query of [runsQuery, resultsQuery, classRunsQuery]) {
      expect(query(7, 1)).toContain("competitors.classid = 7");
      expect(() => query(NaN, 1)).toThrow();
    }
  });

  it("select runs of the competitor in all the stages", () => {
    expect(competitorRunIdsQuery(101)).toContain("WHERE competitorid = 101");
    expect(() => competitorRunIdsQuery(NaN)).toThrow();
  });

  it("leave out the not running runs except in the Runs tab", () => {
    expect(runsQuery(7, 1)).toContain("runs.isRunning = true");
    expect(resultsQuery(7, 1)).toContain("runs.isRunning = true");
    expect(classRunsQuery(7, 1)).not.toContain("runs.isRunning = true");
  });

  it("filter late entries by owner only when one is given", () => {
    expect(lateEntriesQuery(2, "a@example.com")).toContain("AND qxchanges.user_id = 'a@example.com'");
    expect(lateEntriesQuery(2, undefined)).not.toContain("qxchanges.user_id =");
    expect(lateEntriesQuery(2, undefined)).toContain("qxchanges.stage_id = 2");
  });

  it("filter late entries by change id only when one is given", () => {
    expect(lateEntriesQuery(2, undefined, 9)).toContain("AND qxchanges.id = 9");
    expect(lateEntriesQuery(2, undefined)).not.toContain("qxchanges.id =");
    expect(() => lateEntriesQuery(2, undefined, 1.5)).toThrow();
  });
});
