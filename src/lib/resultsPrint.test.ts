import { describe, expect, it } from "vitest";
import { rankResults, type ResultRow } from "./results";
import { escapeHtml, resultsPrintHtml } from "./resultsPrint";

const row = (id: number, timems: number, lastname: string, flags: Partial<ResultRow> = {}): ResultRow =>
  ({ id, timems, starttimems: 0, competitor_id: id + 100, lastname, firstname: "Jan", registration: `ABC${id}`, ...flags });

describe("escapeHtml", () => {
  it("escapes the markup characters", () => {
    expect(escapeHtml(`<b class="x">Tom & 'Jerry'</b>`)).toBe("&lt;b class=&quot;x&quot;&gt;Tom &amp; &#39;Jerry&#39;&lt;/b&gt;");
  });
});

describe("resultsPrintHtml", () => {
  const html = resultsPrintHtml({
    title: "Spring <Cup>",
    subtitle: "Results – Stage 2",
    classes: [
      { name: "H21", rows: rankResults([row(1, 3723000, "Novák"), row(2, 3600000, "Svoboda"), row(3, 0, "Dvořák", { mispunch: true })]) },
      { name: "D10", rows: [] },
    ],
  });

  it("escapes the texts", () => {
    expect(html).toContain("<h1>Spring &lt;Cup&gt;</h1>");
  });

  it("prints a ranked table per class with the losses and statuses", () => {
    const rows = [...html.matchAll(/<tr>\s*<td class="num">(.*?)<\/td>\s*<td>(.*?)<\/td>\s*<td>.*?<\/td>\s*<td class="num">(.*?)<\/td>\s*<td class="num">(.*?)<\/td>/g)]
      .map(m => m.slice(1));
    expect(rows).toEqual([
      ["1.", "Svoboda Jan", "60:00", ""],
      ["2.", "Novák Jan", "62:03", "+2:03"],
      ["", "Dvořák Jan", "MP", ""],
    ]);
    expect(html).toContain(`<th colspan="5" class="class-name">H21 <span class="count">(3)</span></th>`);
  });

  it("marks a class without runners", () => {
    expect(html).toContain("No runners");
  });
});
