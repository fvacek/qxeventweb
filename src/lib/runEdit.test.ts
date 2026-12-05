import { toCpon } from "libshv-js";
import { describe, expect, it } from "vitest";
import { applyRunEdit, deleteCompetitorRpcParams, dropChangedEdits, expectedRunValues, insertCompetitorRpcParams, insertCompetitorRunsRpcParams, NEW_RUN_ROW, parseResultTime, parseTimeOfDay, saveCompetitorRunsRpcParams, swapStartsRpcParams, updateRunRpcParams, type RunEdit } from "./runEdit";
import type { RunRow } from "./runs";

const stageStart = new Date(2026, 5, 1, 10, 0, 0);
const MIN = 60_000;
const row: RunRow = {
  id: 1, competitor_id: 101, isrunning: true, lastname: "Novak", firstname: "Jan", registration: "ABC1234", siid: 777,
  starttimems: 5 * MIN, finishtimems: 35 * MIN + 250, timems: 30 * MIN + 250,
};
const apply = (text: RunEdit["text"], flags: RunEdit["flags"] = {}, base = row) => applyRunEdit(base, { text, flags }, stageStart);

describe("parseTimeOfDay", () => {
  it("returns msec since the stage start", () => {
    expect(parseTimeOfDay("10:05:00", stageStart)).toBe(5 * MIN);
    expect(parseTimeOfDay("10:05", stageStart)).toBe(5 * MIN);
    expect(parseTimeOfDay("10:05:00.5", stageStart)).toBe(5 * MIN + 500);
    expect(parseTimeOfDay("9:55:00", stageStart)).toBe(-5 * MIN);
  });

  it("passes midnight in a night stage", () => {
    expect(parseTimeOfDay("00:30:00", new Date(2026, 5, 1, 22, 0, 0))).toBe(150 * MIN);
  });

  it("rejects invalid times", () => {
    for (const text of ["", "10", "25:00:00", "10:60:00", "10:00:60", "x"]) expect(parseTimeOfDay(text, stageStart)).toBeUndefined();
  });
});

describe("parseResultTime", () => {
  it("parses minutes over an hour", () => {
    expect(parseResultTime("75:03")).toBe(75 * MIN + 3000);
    expect(parseResultTime("5:60")).toBeUndefined();
    expect(parseResultTime("5")).toBeUndefined();
  });
});

describe("applyRunEdit", () => {
  it("changes nothing when the texts are the shown ones", () => {
    const { change, errors } = apply({ lastname: "Novak", siid: "777", finishtimems: "10:35:00", timems: "30:00" }, { mispunch: false });
    expect(change).toStrictEqual({ run: {}, competitor: {} });
    expect(errors).toStrictEqual({});
  });

  it("splits the change to the run and the competitor", () => {
    expect(apply({ lastname: " Novakova ", registration: "", siid: "" }, { mispunch: true }).change).toStrictEqual({
      run: { siid: undefined, mispunch: true },
      competitor: { lastname: "Novakova", registration: undefined },
    });
  });

  it("recomputes the run time with the penalty", () => {
    const { change, row: edited } = apply({ finishtimems: "10:40:00" }, {}, { ...row, penaltytimems: MIN });
    expect(change.run).toStrictEqual({ finishtimems: 40 * MIN, timems: 36 * MIN });
    expect(edited.timems).toBe(36 * MIN);
  });

  it("clears the run time with the finish time", () => {
    expect(apply({ finishtimems: "" }).change.run).toStrictEqual({ finishtimems: undefined, timems: undefined });
  });

  it("keeps the run time empty when a runner without finish gets another start", () => {
    const onCourse = { ...row, finishtimems: undefined, timems: 0 };
    expect(apply({ starttimems: "10:06:00" }, {}, onCourse).change.run).toStrictEqual({ starttimems: 6 * MIN });
  });

  it("prefers the edited run time to the computed one", () => {
    expect(apply({ finishtimems: "10:40:00", timems: "33:00" }).change.run).toStrictEqual({ finishtimems: 40 * MIN, timems: 33 * MIN });
    expect(apply({ finishtimems: "10:40:00", timems: "30:00" }).change.run).toStrictEqual({ finishtimems: 40 * MIN });
  });

  it("changes the running flag", () => {
    expect(apply({}, { isrunning: true }).change.run).toStrictEqual({});
    const { row: edited, change } = apply({}, { isrunning: false });
    expect(edited.isrunning).toBe(false);
    expect(change.run).toStrictEqual({ isrunning: false });
    expect(apply({}, { isrunning: false }, NEW_RUN_ROW).change.run).toStrictEqual({ isrunning: false });
  });

  it("changes the card flags", () => {
    expect(apply({}, { cardlent: true, cardreturned: false }).change.run).toStrictEqual({ cardlent: true });
    expect(apply({}, { cardlent: false }, { ...row, cardlent: true }).change.run).toStrictEqual({ cardlent: false });
  });

  it("reports invalid values", () => {
    expect(Object.keys(apply({ siid: "12a", starttimems: "10", timems: "x" }).errors)).toEqual(["siid", "starttimems", "timems"]);
    expect(apply({ finishtimems: "10:04:00" }).errors).toHaveProperty("finishtimems");
  });
});

describe("insertCompetitorRpcParams and insertCompetitorRunsRpcParams", () => {
  it("sends the filled fields without the record ID", () => {
    const { change, errors } = apply({ lastname: "Dvorak", firstname: "", siid: "5", starttimems: "10:05:00" }, {}, NEW_RUN_ROW);
    expect(errors).toStrictEqual({});
    expect(toCpon(insertCompetitorRpcParams(7, change.competitor))).toBe('{"competitor":{"classid":7,"lastname":"Dvorak"},"op":"Insert"}');
    expect(toCpon(insertCompetitorRunsRpcParams(2, [{ stageId: 3, run: change.run }]))).toBe(
      '{"commands":[{"Create":{"table":"runs","record":{"competitorid":2,"stageid":3,"siid":5,"starttimems":300000}}}]}');
  });

  it("sets the competitor fields again in a repeated save", () => {
    expect(toCpon(insertCompetitorRunsRpcParams(2, [], { lastname: "Dvorak", firstname: undefined }))).toBe(
      '{"commands":[{"Update":{"table":"competitors","id":2,"record":{"lastname":"Dvorak","firstname":null},"expected":{}}}]}');
  });
});

describe("updateRunRpcParams", () => {
  it("sends cleared fields as null and omits the unchanged ones", () => {
    const { change } = apply({ siid: "", finishtimems: "10:40:00" }, { mispunch: true });
    expect(toCpon(updateRunRpcParams(1, change.run))).toBe(
      '{"run_id":1,"run":{"siid":null,"finishtimems":2400000,"timems":2100000,"mispunch":true},"op":"Update"}');
  });
});

describe("expectedRunValues", () => {
  it("expects the changed columns as they were read", () => {
    expect(expectedRunValues(row, { siid: 5, mispunch: true, cardlent: true })).toStrictEqual({ siid: 777, mispunch: false, cardlent: false });
  });

  it("expects all the times when one of them changes", () => {
    expect(expectedRunValues(row, { starttimems: 0 })).toStrictEqual({ starttimems: 5 * MIN, finishtimems: 35 * MIN + 250, timems: 30 * MIN + 250 });
  });

  it("doesn't expect a zero run time, it can be null in the DB", () => {
    const notFinished = { ...row, finishtimems: undefined, timems: 0 };
    expect(expectedRunValues(notFinished, { timems: 60000 })).toStrictEqual({ starttimems: 5 * MIN, finishtimems: undefined });
  });
});

describe("saveCompetitorRunsRpcParams", () => {
  it("updates the changed records only, expecting their values as read", () => {
    const { change } = apply({ lastname: "Dvorak", registration: "", siid: "5" });
    const other = { ...row, id: 2 };
    expect(toCpon(saveCompetitorRunsRpcParams({ row, change: change.competitor }, [{ row, change: change.run }, { row: other, change: {} }]))).toBe(
      '{"commands":[{"Update":{"table":"competitors","id":101,"record":{"lastname":"Dvorak","registration":null},'
      + '"expected":{"lastname":"Novak","registration":"ABC1234"}}},'
      + '{"Update":{"table":"runs","id":1,"record":{"siid":5},"expected":{"siid":777}}}]}');
  });
});

describe("deleteCompetitorRpcParams", () => {
  it("deletes the runs before the competitor", () => {
    expect(toCpon(deleteCompetitorRpcParams(101, [1, 2]))).toBe(
      '{"commands":[{"Delete":{"table":"runs","id":1}},{"Delete":{"table":"runs","id":2}},{"Delete":{"table":"competitors","id":101}}]}');
  });
});

describe("swapStartsRpcParams", () => {
  it("expects the current start times, a missing one is null", () => {
    expect(toCpon(swapStartsRpcParams({ id: 1, starttimems: 60000 }, { id: 2, starttimems: undefined }))).toBe(
      '{"commands":[{"Update":{"table":"runs","id":1,"record":{"starttimems":null},"expected":{"starttimems":60000}}},'
      + '{"Update":{"table":"runs","id":2,"record":{"starttimems":60000},"expected":{"starttimems":null}}}]}');
  });
});

describe("dropChangedEdits", () => {
  it("drops the edits of the fields changed by somebody else only", () => {
    const edit: RunEdit = { text: { siid: "5", lastname: "Dvorak", starttimems: "10:06:00" }, flags: { mispunch: true, cardlent: true } };
    const next = { ...row, siid: 6, starttimems: row.starttimems, firstname: "Petr", cardlent: true };
    expect(dropChangedEdits(edit, row, next)).toStrictEqual({
      edit: { text: { lastname: "Dvorak", starttimems: "10:06:00" }, flags: { mispunch: true } },
      dropped: ["siid", "cardlent"],
    });
  });
});
