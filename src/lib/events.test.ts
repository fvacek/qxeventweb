import { describe, expect, it } from "vitest";
import { SqlOperation } from "~/schema/rpc-sql-schema";
import type { EventTableRecord } from "~/schema/event-record-schema";
import { applyRecChngToEvents } from "./events";

const event = (id: number, name: string): EventTableRecord => ({ id, name, owner: "o@example.com", db_mode: "Master" });
const rows = () => [event(1, "Cup"), event(2, "Race")];

describe("applyRecChngToEvents", () => {
  it("patches an updated event", () => {
    const result = applyRecChngToEvents(rows(), { table: "events", id: 2, op: SqlOperation.Update, record: { name: "Night race" } });
    expect(result.map(e => e.name)).toEqual(["Cup", "Night race"]);
  });

  it("appends an inserted event with defaults for the missing fields", () => {
    const result = applyRecChngToEvents(rows(), { table: "events", id: 3, op: SqlOperation.Insert, record: { owner: "n@example.com" } });
    expect(result.at(-1)).toMatchObject({ id: 3, owner: "n@example.com", db_mode: "Replica" });
  });

  it("removes a deleted event", () => {
    expect(applyRecChngToEvents(rows(), { table: "events", id: 1, op: SqlOperation.Delete }).map(e => e.id)).toEqual([2]);
  });

  it("ignores other tables", () => {
    const before = rows();
    expect(applyRecChngToEvents(before, { table: "runs", id: 1, op: SqlOperation.Delete })).toBe(before);
  });
});
