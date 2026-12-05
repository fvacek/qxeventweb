import { fullName } from "~/lib/runnerEntry";
import { bestTimems, formatLoss, formatResultTime, resultStatus, type ResultRow } from "~/lib/results";

export type PrintedClass = { name: string; rows: ResultRow[] };

export type ResultsPrint = {
  title: string;
  /** Line under the title, e.g. the date and stage. */
  subtitle?: string;
  /** Text in the bottom line, e.g. when it was printed. */
  footer?: string;
  classes: PrintedClass[];
  /** Starts every class on a new page, each page with its own header and footer, so the pages can be posted separately. */
  classPerPage?: boolean;
};

const ESCAPES: Record<string, string> = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };

export function escapeHtml(text: string): string {
  return text.replace(/[&<>"']/g, c => ESCAPES[c]);
}

/** Run time of a ranked runner, else the status (MP, DNS, ...), empty for a runner still on course. */
function printedTime(row: ResultRow): string {
  const status = resultStatus(row);
  if (status === "OK") return formatResultTime(row.timems);
  return status ?? "";
}

function classSection(cls: PrintedClass): string {
  const best = bestTimems(cls.rows);
  const rows = cls.rows.map(row => `
        <tr>
          <td class="num">${row.order === undefined ? "" : `${row.order}.`}</td>
          <td>${escapeHtml(fullName(row.lastname, row.firstname))}</td>
          <td>${escapeHtml(row.registration ?? "")}</td>
          <td class="num">${escapeHtml(printedTime(row))}</td>
          <td class="num">${escapeHtml(formatLoss(row, best))}</td>
        </tr>`).join("");
  return `
    <table>
      <colgroup><col class="pos"><col><col class="reg"><col class="time"><col class="time"></colgroup>
      <thead>
        <tr><th colspan="5" class="class-name">${escapeHtml(cls.name)} <span class="count">(${cls.rows.length})</span></th></tr>
        <tr class="columns"><th class="num">#</th><th>Name</th><th>Reg</th><th class="num">Time</th><th class="num">Loss</th></tr>
      </thead>
      <tbody>${rows || `<tr><td colspan="5" class="empty">No runners</td></tr>`}</tbody>
    </table>`;
}

const STYLE = `
  @page { size: A4 portrait; margin: 15mm 15mm 18mm; }
  * { box-sizing: border-box; }
  body { margin: 0; font-family: system-ui, sans-serif; font-size: 10pt; color: #000; }
  header { border-bottom: 1.5pt solid #000; margin-bottom: 4mm; padding-bottom: 2mm; }
  h1 { font-size: 16pt; margin: 0; }
  .subtitle { margin-top: 1mm; font-size: 11pt; }
  table { width: 100%; border-collapse: collapse; table-layout: fixed; margin-bottom: 5mm; }
  th { text-align: left; padding: 0.5mm 1mm; font-size: 9pt; }
  th.class-name { font-size: 12pt; padding: 0 0 1mm; }
  .count { font-weight: normal; font-size: 10pt; }
  tr.columns th { border-bottom: 0.75pt solid #000; }
  td { padding: 0.5mm 1mm; overflow: hidden; white-space: nowrap; text-overflow: ellipsis; }
  tbody tr:nth-child(even) td { background: #eee; }
  tr { break-inside: avoid; }
  .num { text-align: right; font-variant-numeric: tabular-nums; }
  col.pos { width: 10mm; }
  col.reg { width: 25mm; }
  col.time { width: 18mm; }
  .empty { font-style: italic; }
  section.page + section.page { break-before: page; }
  footer { margin-top: 4mm; border-top: 0.5pt solid #000; padding-top: 1mm; font-size: 8pt; }
  * { -webkit-print-color-adjust: exact; print-color-adjust: exact; }
  @media screen {
    body { max-width: 190mm; margin: 0 auto; padding: 8mm 4mm; }
    section.page + section.page { margin-top: 12mm; }
  }
`;

/** Standalone HTML document of the results, one table per class (optionally one class per page), for printing or publishing as a web page. */
export function resultsPrintHtml(print: ResultsPrint): string {
  const header = `
  <header>
    <h1>${escapeHtml(print.title)}</h1>
    ${print.subtitle ? `<div class="subtitle">${escapeHtml(print.subtitle)}</div>` : ""}
  </header>`;
  const footer = print.footer ? `
  <footer>${escapeHtml(print.footer)}</footer>` : "";
  const body = print.classPerPage
    ? print.classes.map(cls => `
<section class="page">${header}${classSection(cls)}${footer}
</section>`).join("")
    : `${header}${print.classes.map(classSection).join("")}${footer}`;
  return `<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>${escapeHtml(print.title)}</title>
  <style>${STYLE}</style>
</head>
<body>${body}
</body>
</html>`;
}
