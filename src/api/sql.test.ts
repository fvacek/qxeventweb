import { describe, expect, it } from "vitest";
import { classesQuery, lateEntriesQuery, registrationQuery, runsQuery, sqlQuotedString } from "./sql";

describe("sqlQuotedString", () => {
  it("doubles single quotes", () => {
    expect(sqlQuotedString("O'Brien")).toBe("'O''Brien'");
  });
});

describe("queries", () => {
  it("quote the interpolated strings", () => {
    expect(runsQuery("H21' OR 1=1 --", 1)).toContain("classes.name = 'H21'' OR 1=1 --'");
    expect(registrationQuery("ABC'1")).toContain("registrations.registration = 'ABC''1'");
  });

  it("reject a non-integer stage", () => {
    expect(() => classesQuery(1.5)).toThrow();
    expect(() => runsQuery("H21", NaN)).toThrow();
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
