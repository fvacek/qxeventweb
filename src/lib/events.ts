import type { EventTableRecord } from "~/schema/event-record-schema";
import { SqlOperation, type RecChng } from "~/schema/rpc-sql-schema";

/** Applies a recchng of qxeventd's `events` table to the event list. */
export function applyRecChngToEvents(rows: EventTableRecord[], recchng: RecChng): EventTableRecord[] {
  const { table, id, record, op } = recchng;
  if (table !== "events" || typeof id !== "number") return rows;
  switch (op) {
    case SqlOperation.Update:
      return rows.map(event => event.id === id ? { ...event, ...record } : event);
    case SqlOperation.Insert: {
      const inserted: EventTableRecord = {
        id,
        name: undefined,
        date: undefined,
        time: undefined,
        stage_count: undefined,
        owner: "",
        db_mode: "Replica",
      };
      return [...rows, { ...inserted, ...record }];
    }
    case SqlOperation.Delete:
      return rows.filter(event => event.id !== id);
  }
  return rows;
}
