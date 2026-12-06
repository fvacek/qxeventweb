import { describe, expect, it } from "vitest";
import { classRunsQuery, classesQuery, competitorRunIdsQuery, competitorRunsQuery, lateEntriesQuery, registrationQuery, resultsQuery, runCardQuery, runsQuery, globPattern, searchRegistrationsQuery, sqlQuotedString, stageResultsQuery } from "./sql";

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

  it("select the last card of the run", () => {
    expect(runCardQuery(42)).toContain("WHERE runId = 42");
    expect(runCardQuery(42)).toContain("ORDER BY id DESC");
    expect(() => runCardQuery(NaN)).toThrow();
  });

  it("select runs of the competitor in all the stages", () => {
    expect(competitorRunIdsQuery(101)).toContain("WHERE competitorid = 101");
    expect(() => competitorRunIdsQuery(NaN)).toThrow();
    expect(competitorRunsQuery(101)).toContain("WHERE runs.competitorid = 101");
    expect(competitorRunsQuery(101)).toContain("runs.stageid");
    expect(() => competitorRunsQuery(NaN)).toThrow();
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

describe("globPattern", () => {
  const matches = (pattern: string, text: string) => new RegExp(`^${pattern}$`, "u").test(text);

  it("ignores case and diacritics on both sides", () => {
    for (const typed of ["novak", "NOVÁK", "Nova\u0301k"]) {
      for (const name of ["Novák", "NOVÁK", "Novak"]) expect(matches(globPattern(typed), name)).toBe(true);
    }
    expect(matches(globPattern("novak"), "Novik")).toBe(false);
  });

  it("escapes the wildcards", () => {
    expect(globPattern("1*?[]^-")).toBe("1[*][?][[]]^-");
  });
});

describe("searchRegistrationsQuery", () => {
  it("requires every word", () => {
    const sql = searchRegistrationsQuery(" 12  34 ");
    expect(sql).toContain("GLOB '*12*' AND");
    expect(sql).toContain("GLOB '*34*'");
  });

  it("quotes the text and rejects an empty one", () => {
    expect(searchRegistrationsQuery("1'2")).toContain("'*1''2*'");
    expect(() => searchRegistrationsQuery("  ")).toThrow();
  });
});

describe("stageResultsQuery", () => {
  it("lists the classes and rejects no class or a non-integer ID", () => {
    expect(stageResultsQuery([3, 7], 2)).toContain("competitors.classid IN (3, 7)");
    expect(() => stageResultsQuery([], 2)).toThrow();
    expect(() => stageResultsQuery([1.5], 2)).toThrow();
  });
});
