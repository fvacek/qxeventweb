import { describe, expect, it } from "vitest";
import { cardReadout, formatDayTime, formatInterval, parsePunches, siInterval, type ReadCard } from "./card";

describe("parsePunches", () => {
  it("parses the QuickEvent punches JSON", () => {
    expect(parsePunches("[[31, 36010, 250], [32, 36100, 0]]")).toEqual([
      { code: 31, time: 36010, msec: 250 },
      { code: 32, time: 36100, msec: 0 },
    ]);
  });

  it("takes no punches as empty", () => {
    expect(parsePunches(null)).toEqual([]);
    expect(parsePunches("")).toEqual([]);
    expect(parsePunches("[]")).toEqual([]);
  });

  it("rejects a malformed list", () => {
    expect(() => parsePunches("{}")).toThrow();
    expect(() => parsePunches("[1]")).toThrow();
  });
});

describe("times", () => {
  it("formats the day time", () => {
    expect(formatDayTime(10 * 3600 + 5 * 60 + 7)).toBe("10:05:07");
  });

  it("wraps the interval in 12 hours", () => {
    expect(siInterval(100, 160)).toBe(60);
    expect(siInterval(12 * 3600 - 30, 30)).toBe(60);
  });

  it("formats the interval", () => {
    expect(formatInterval(65)).toBe("1:05");
    expect(formatInterval(3600 + 65)).toBe("1:01:05");
  });
});

describe("cardReadout", () => {
  const card: ReadCard = { id: 1, siid: 123, starttime: 36000, finishtime: 36300, punches: [{ code: 31, time: 36060, msec: 0 }, { code: 32, time: 36200, msec: 0 }] };

  it("gives the elapsed and split times from the card start", () => {
    expect(cardReadout(card, undefined)).toEqual({
      check: undefined,
      start: "10:00:00",
      lines: [
        { label: "1", code: 31, time: "10:01:00", elapsed: "1:00", split: "1:00" },
        { label: "2", code: 32, time: "10:03:20", elapsed: "3:20", split: "2:20" },
        { label: "Finish", code: undefined, time: "10:05:00", elapsed: "5:00", split: "1:40", finish: true },
      ],
    });
  });

  it("uses the run start when the card has none", () => {
    const readout = cardReadout({ ...card, starttime: undefined, checktime: 35900 }, 35940);
    expect(readout).toMatchObject({ check: "09:58:20", start: "09:59:00" });
    expect(readout.lines[0]).toMatchObject({ elapsed: "2:00", split: "2:00" });
  });

  it("shows the 12 hour card times after the 24 hour run start", () => {
    const pm = 12 * 3600;
    const readout = cardReadout({ ...card, starttime: undefined, checktime: 35900 }, 35940 + pm);
    expect([readout.check, readout.start, ...readout.lines.map(line => line.time)])
      .toEqual(["21:58:20", "21:59:00", "22:01:00", "22:03:20", "22:05:00"]);
    expect(readout.lines[0]).toMatchObject({ elapsed: "2:00", split: "2:00" });
  });

  it("leaves the missing times empty", () => {
    const readout = cardReadout({ ...card, starttime: undefined, finishtime: undefined }, undefined);
    expect(readout.start).toBeUndefined();
    expect(readout.lines.at(-1)).toEqual({ label: "Finish", code: undefined, time: undefined, finish: true });
  });
});
