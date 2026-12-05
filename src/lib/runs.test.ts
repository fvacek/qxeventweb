import { describe, expect, it } from "vitest";
import { SqlOperation, type RecChng } from "~/schema/rpc-sql-schema";
import { RUN_FLAGS, runStatus } from "./results";
import { applyRecChngToRuns, canMoveStart, CARD_FLAGS, cardRentStatus, parseStageRunRows, slotsBetweenRuns, sortRuns, type RunRow } from "./runs";

const row = (id: number, starttimems: number | undefined, timems = 0): RunRow =>
  ({ id, isrunning: true, siid: id * 1000, starttimems, timems, competitor_id: id + 100 });
const rows = () => sortRuns([row(4, undefined), row(3, 3000), row(2, 2000, 50000), row(1, 1000, 60000)]);
const ids = (rs: RunRow[]) => rs.map(r => r.id);
const apply = (recchng: RecChng) => applyRecChngToRuns(rows(), recchng, 1, 7);

describe("applyRecChngToRuns", () => {
  it("sorts by start time, runs without one last", () => {
    expect(ids(rows())).toEqual([1, 2, 3, 4]);
    expect(ids(apply({ table: "runs", id: 1, op: SqlOperation.Update, record: { startTimeMs: 2500 } }).rows)).toEqual([2, 1, 3, 4]);
  });

  it("keeps the order when a runner finishes", () => {
    const { rows: result } = apply({ table: "runs", id: 3, op: SqlOperation.Update, record: { timeMs: 40000 } });
    expect(ids(result)).toEqual([1, 2, 3, 4]);
    expect(result[2]).toMatchObject({ timems: 40000 });
    expect(result[2]).not.toHaveProperty("order");
  });

  it("patches the SI number", () => {
    expect(apply({ table: "runs", id: 2, op: SqlOperation.Update, record: { siId: 777 } }).rows[1].siid).toBe(777);
    expect(apply({ table: "runs", id: 2, op: SqlOperation.Update, record: { siId: null } }).rows[1].siid).toBeUndefined();
  });

  it("patches the finish time", () => {
    const { rows: result } = apply({ table: "runs", id: 3, op: SqlOperation.Update, record: { finishTimeMs: 43000, timeMs: 40000 } });
    expect(result[2]).toMatchObject({ finishtimems: 43000, timems: 40000 });
    expect(applyRecChngToRuns(result, { table: "runs", id: 3, op: SqlOperation.Update, record: { finishTimeMs: null } }, 1, 7).rows[2].finishtimems).toBeUndefined();
  });

  it("patches the run flags", () => {
    const { rows: result } = apply({ table: "runs", id: 3, op: SqlOperation.Update, record: { notStart: true } });
    expect(runStatus(result[2])).toBe("DNS");
    const { rows: cleared } = applyRecChngToRuns(result, { table: "runs", id: 3, op: SqlOperation.Update, record: { notStart: false } }, 1, 7);
    expect(runStatus(cleared[2])).toBeUndefined();
  });

  it("patches the card flags", () => {
    const { rows: result } = apply({ table: "runs", id: 3, op: SqlOperation.Update, record: { cardLent: true, cardReturned: false } });
    expect(result[2]).toMatchObject({ cardlent: true, cardreturned: false });
  });

  it("keeps a run that is not running", () => {
    const { rows: result, reload } = apply({ table: "runs", id: 2, op: SqlOperation.Update, record: { isRunning: false } });
    expect(ids(result)).toEqual([1, 2, 3, 4]);
    expect(result[1].isrunning).toBe(false);
    expect(reload).toBe(false);
    expect(applyRecChngToRuns(result, { table: "runs", id: 2, op: SqlOperation.Update, record: { isRunning: true } }, 1, 7).rows[1].isrunning).toBe(true);
  });

  it("removes a run moved to another stage and reloads for one entering the stage", () => {
    expect(ids(apply({ table: "runs", id: 2, op: SqlOperation.Update, record: { stageId: 2 } }).rows)).toEqual([1, 3, 4]);
    expect(apply({ table: "runs", id: 9, op: SqlOperation.Update, record: { stageId: 1 } }).reload).toBe(true);
  });
});

describe("cardRentStatus", () => {
  it("combines the card flags with the rent table", () => {
    expect(cardRentStatus(row(1, 1000), false)).toBe("Not a rented card");
    expect(cardRentStatus(row(1, 1000), true)).toBe("Rented card");
    expect(cardRentStatus({ ...row(1, 1000), cardlent: true }, false)).toBe("Rented card");
    expect(cardRentStatus({ ...row(1, 1000), cardlent: true, cardreturned: true }, true)).toBe("Rented and returned");
  });
});

describe("slotsBetweenRuns", () => {
  it("assigns every free slot to exactly one gap", () => {
    const slots = [500, 1000, 1500, 1800, 4000];
    const sorted = rows();
    const gaps = [...sorted, undefined].map((later, i) => slotsBetweenRuns(slots, sorted[i - 1], later, r => r.starttimems));
    expect(gaps).toEqual([[500], [1000, 1500, 1800], [], [4000], []]);
  });
});

describe("canMoveStart", () => {
  it("allows only a run without finish, time and flags", () => {
    expect(canMoveStart(row(1, 1000))).toBe(true);
    expect(canMoveStart({ ...row(1, undefined), isrunning: false })).toBe(true);
    expect(canMoveStart(row(1, 1000, 60000))).toBe(false);
    expect(canMoveStart({ ...row(1, 1000), finishtimems: 61000 })).toBe(false);
    expect(canMoveStart({ ...row(1, 1000), notstart: true })).toBe(false);
  });
});

describe("parseStageRunRows", () => {
  // Columns of `competitorRunsQuery`, without the competitor's fields.
  const names = ["id", "isrunning", "siid", "starttimems", "finishtimems", "penaltytimems", "timems", ...RUN_FLAGS, ...CARD_FLAGS, "competitor_id", "stageid"];
  const row = (values: Record<string, unknown>) => names.map(name => values[name] ?? null);

  it("maps the runs by stage without the competitor columns, the first run of a stage wins", () => {
    const result = {
      fields: names.map(name => ({ name })),
      rows: [
        row({ id: 11, isrunning: true, siid: 1234, starttimems: 60000, timems: 0, cardlent: true, competitor_id: 5, stageid: 1 }),
        row({ id: 12, isrunning: false, timems: 0, competitor_id: 5, stageid: 2 }),
        row({ id: 13, isrunning: true, timems: 0, competitor_id: 5, stageid: 2 }),
      ],
    };
    const runs = parseStageRunRows(result as never);
    expect([...runs.keys()]).toEqual([1, 2]);
    expect(runs.get(1)).toMatchObject({ id: 11, isrunning: true, siid: 1234, starttimems: 60000, cardlent: true, competitor_id: 5 });
    expect(runs.get(1)?.lastname).toBeUndefined();
    expect(runs.get(2)).toMatchObject({ id: 12, isrunning: false });
  });
});
