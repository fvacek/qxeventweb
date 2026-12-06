import type { RpcValue } from "libshv-js";
import { createSqlTable } from "~/lib/SqlTable";
import { optionalNumber } from "~/lib/results";

/** QuickEvent SI time of a card without the time. */
const NO_SI_TIME = 0xEEEE;
/** SI times are in the 12 hour range in QuickEvent, the intervals wrap around it. */
const HALF_DAY_SEC = 12 * 60 * 60;

/** SI card punch, the time in seconds since midnight (QuickEvent may store it in the 12 hour range). */
export type CardPunch = { code: number; time: number; msec: number };

/** SI card readout of the `cards` table, times in seconds since midnight, undefined when the card has none. */
export type ReadCard = {
  id: number;
  siid: number;
  checktime?: number;
  starttime?: number;
  finishtime?: number;
  punches: CardPunch[];
};

function siTime(value: unknown): number | undefined {
  const time = optionalNumber(value);
  return time === undefined || time === NO_SI_TIME ? undefined : time;
}

/** Parses the `cards.punches` JSON, `[[code, seconds, msec], ...]` as QuickEvent stores them. */
export function parsePunches(json: unknown): CardPunch[] {
  if (typeof json !== "string" || json.trim() === "") return [];
  const list: unknown = JSON.parse(json);
  if (!Array.isArray(list)) throw new Error("Card punches are not a list");
  return list.map(item => {
    if (!Array.isArray(item)) throw new Error("Card punch is not a list");
    return { code: Number(item[0] ?? 0), time: Number(item[1] ?? 0), msec: Number(item[2] ?? 0) };
  });
}

/** Parses the result of `runCardQuery`, undefined when the run has no card read out. */
export function parseReadCard(result: RpcValue): ReadCard | undefined {
  const table = createSqlTable(result);
  if (table.rowCount() === 0) return undefined;
  return {
    id: Number(table.get(0, "id")),
    siid: Number(table.get(0, "siid")),
    checktime: siTime(table.get(0, "checktime")),
    starttime: siTime(table.get(0, "starttime")),
    finishtime: siTime(table.get(0, "finishtime")),
    punches: parsePunches(table.get(0, "punches")),
  };
}

/** Seconds since midnight as hh:mm:ss. */
export function formatDayTime(sec: number): string {
  const s = ((Math.floor(sec) % 86400) + 86400) % 86400;
  return [Math.floor(s / 3600), Math.floor(s / 60) % 60, s % 60].map(n => n.toString().padStart(2, "0")).join(":");
}

/** Interval from `from` to `to` in seconds, wrapped to the 12 hour range like the SI times. */
export function siInterval(from: number, to: number): number {
  return (((to - from) % HALF_DAY_SEC) + HALF_DAY_SEC) % HALF_DAY_SEC;
}

/** Interval in seconds as m:ss, h:mm:ss over an hour. */
export function formatInterval(sec: number): string {
  const h = Math.floor(sec / 3600);
  const m = Math.floor(sec / 60) % 60;
  const ss = (sec % 60).toString().padStart(2, "0");
  return h > 0 ? `${h}:${m.toString().padStart(2, "0")}:${ss}` : `${m}:${ss}`;
}

/** Punch line of the card readout, `finish` for the finish line. */
export type CardLine = { label: string; code?: number; time?: string; elapsed?: string; split?: string; finish?: boolean };

/** Readout of the card as QuickEvent shows it, the check and start times above the punch lines. */
export type CardReadout = { check?: string; start?: string; lines: CardLine[] };

/**
 * Readout of the card: the check and start times and the lines of the punches and finish,
 * each with the time since the start and since the previous punch.
 * @param runStart start in seconds since midnight used when the card has no start punch (the start list time)
 */
export function cardReadout(card: ReadCard, runStart: number | undefined): CardReadout {
  const start = card.starttime ?? runStart;
  // Card times may be in the 12 hour range, they are shown in the 12 hours after (the check before) the start then.
  const afterStart = (time: number) => start === undefined ? time : start + siInterval(start, time);
  const beforeStart = (time: number) => start === undefined ? time : start - siInterval(time, start);
  let prev = start;
  const timed = (label: string, time: number | undefined, code?: number): CardLine => {
    const line: CardLine = { label, code, time: time === undefined ? undefined : formatDayTime(afterStart(time)) };
    if (time !== undefined && start !== undefined) line.elapsed = formatInterval(siInterval(start, time));
    if (time !== undefined && prev !== undefined) line.split = formatInterval(siInterval(prev, time));
    if (time !== undefined) prev = time;
    return line;
  };
  const lines = card.punches.map((punch, i) => timed(String(i + 1), punch.time, punch.code));
  lines.push({ ...timed("Finish", card.finishtime), finish: true });
  return {
    check: card.checktime === undefined ? undefined : formatDayTime(beforeStart(card.checktime)),
    start: start === undefined ? undefined : formatDayTime(start),
    lines,
  };
}
