import { createEffect, createMemo, createSignal, onCleanup } from "solid-js";
import { useWsClient } from "~/context/WsClient";
import { useQxEventApi } from "~/api/qxeventApi";
import { Button } from "~/components/ui/button";
import { Table, type TableColumn } from "~/components/ui/table";
import { ClassSelector } from "~/components/ClassSelector";
import type { ClassDef } from "~/lib/classDef";
import { createDebounced, createLiveRows } from "~/lib/reactive";
import { formatStartTime, fullName } from "~/lib/runnerEntry";
import { applyRecChngToResults, isFinished, isOnCourse, resultStatus, type ResultRow } from "~/lib/results";
import type { EventConfig } from "~/lib/eventConfig";
import type { RecChng } from "~/schema/rpc-sql-schema";
import type { Listen } from "~/lib/emitter";

// A new competitor's runs arrive as separate inserts followed by updates, so the reload waits for them.
const RESULTS_RELOAD_DELAY_MS = 1000;

function formatResultTime(timems: number): string {
  const totalSeconds = Math.floor(timems / 1000);
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return `${minutes}:${seconds.toString().padStart(2, "0")}`;
}

export default function ResultsTab(props: {
  eventId: number;
  eventConfig: () => EventConfig;
  workingStage: () => number | undefined;
  onRecchng: Listen<RecChng>;
}) {
  const api = useQxEventApi();
  const { status } = useWsClient();

  const [className, setClassName] = createSignal("");
  const [classDef, setClassDef] = createSignal<ClassDef | undefined>(undefined);

  const workingStage = () => props.workingStage();
  const live = createLiveRows({
    args: () => {
      const stage = workingStage();
      if (status() !== "Connected" || stage === undefined || !className()) return undefined;
      return { eventId: props.eventId, className: className(), stage };
    },
    load: ({ eventId, className, stage }) => api.listResults(eventId, className, stage),
  });
  const results = live.rows;
  const stageStart = () => {
    const stage = workingStage();
    return stage === undefined ? undefined : props.eventConfig().stages[stage - 1]?.stageStart;
  };
  // Ticks only while somebody is on course, the estimated times read it.
  const [now, setNow] = createSignal(Date.now());
  const hasRunnersOnCourse = createMemo(() => results().some(isOnCourse));
  createEffect(() => {
    if (!hasRunnersOnCourse()) return;
    setNow(Date.now());
    const timer = setInterval(() => setNow(Date.now()), 1000);
    onCleanup(() => clearInterval(timer));
  });

  /** Time the runner would have when finishing right now, undefined before their start. */
  const estimatedTimems = (row: ResultRow): number | undefined => {
    const start = stageStart();
    if (!start || row.starttimems === undefined) return undefined;
    const elapsed = now() - start.getTime() - row.starttimems;
    return elapsed >= 0 ? elapsed : undefined;
  };

  const formatTime = (row: ResultRow) => {
    if (isFinished(row)) return formatResultTime(row.timems);
    if (!isOnCourse(row)) return "";
    const estimated = estimatedTimems(row);
    return estimated === undefined ? "" : <span class="opacity-50">{formatResultTime(estimated)}</span>;
  };

  const bestTimems = createMemo(() => results().find(row => row.order !== undefined)?.timems);

  const formatLoss = (row: ResultRow): string => {
    if (resultStatus(row) !== "OK") return "";
    const best = bestTimems();
    if (best === undefined || row.timems === best) return "";
    return `+${formatResultTime(row.timems - best)}`;
  };

  const formatStatus = (row: ResultRow) => {
    const status = resultStatus(row);
    if (!status) return "";
    const color = status === "OK" ? "status-ok" : "status-error";
    return <span class={`inline-block w-10 rounded px-1 text-center text-xs font-semibold ${color}`}>{status}</span>;
  };

  const resultColumns: TableColumn<ResultRow>[] = [
    {
      key: "order",
      header: "#",
      cell: (row) => row.order === undefined ? "" : `${row.order}.`,
      sortable: false,
      width: "40px",
      align: "right",
    },
    {
      key: "name",
      header: "Name",
      cell: (row) => (
        <div class="leading-tight">
          <div>{fullName(row.lastname, row.firstname)}</div>
          <div class="text-xs opacity-60">{row.registration}</div>
        </div>
      ),
      sortable: false,
      sortFn: (a, b) => fullName(a.lastname, a.firstname).localeCompare(fullName(b.lastname, b.firstname)),
    },
    {
      key: "starttimems",
      header: "Start",
      cell: (row) => formatStartTime(row.starttimems, stageStart()),
      sortable: false,
      align: "right",
      width: "80px",
    },
    {
      key: "timems",
      header: "Time",
      cell: formatTime,
      sortable: false,
      align: "right",
      width: "64px",
    },
    {
      key: "loss",
      header: "Loss",
      cell: formatLoss,
      sortable: false,
      align: "right",
      width: "64px",
    },
    {
      key: "status",
      header: "Status",
      cell: formatStatus,
      sortable: false,
      align: "center",
      width: "64px",
    },
  ];

  const scheduleReload = createDebounced(live.reload, RESULTS_RELOAD_DELAY_MS);

  props.onRecchng(recchng => {
    const { rows, reload } = applyRecChngToResults(results(), recchng, workingStage(), classDef()?.id);
    live.setRows(rows);
    if (reload) scheduleReload();
  });

  return (
    <div class="flex w-full flex-col items-center justify-center">
      <div class="w-full max-w-7xl space-y-4">
        <div class="flex items-center justify-between">
          <ClassSelector
            className={className}
            setClassName={setClassName}
            setClassDef={setClassDef}
            eventId={() => props.eventId}
            workingStage={workingStage}
          />
          <Button
            variant="outline"
            onClick={live.reload}
            disabled={live.loading() || !className() || status() !== "Connected"}
          >
            {live.loading() ? "Loading..." : "Refresh"}
          </Button>
        </div>

        {live.error() && (
          <div class="text-red-600 p-2 border border-red-300 rounded bg-red-50">
            Load results error: {live.error()}
          </div>
        )}

        <div class="rounded-md table-border">
          <Table
            data={results()}
            columns={resultColumns}
            loading={live.loading()}
            emptyMessage="No results found"
            variant="striped"
            sortable={true}
            globalFilter={true}
          />
        </div>
      </div>
    </div>
  );
}
