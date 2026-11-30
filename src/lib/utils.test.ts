import { describe, expect, it } from "vitest";
import { copyRecordChanges, toRpcValue } from "./utils";

describe("toRpcValue", () => {
  it("converts a Date to an ISO string, also when nested", () => {
    const date = new Date(Date.UTC(2026, 10, 30, 8, 0, 0));
    expect(toRpcValue(date)).toBe("2026-11-30T08:00:00.000Z");
    expect(toRpcValue({ at: date })).toEqual({ at: "2026-11-30T08:00:00.000Z" });
  });
});

describe("copyRecordChanges", () => {
  it("skips fields that keep the same value or object reference", () => {
    const config = { members: { "a@example.com": "Organizer" } };
    const original = { name: "Cup", api_token: "secret", config };
    expect(copyRecordChanges(original, { ...original, name: "Spring Cup" })).toEqual({ name: "Spring Cup" });
  });
});
