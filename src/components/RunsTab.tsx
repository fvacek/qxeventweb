import { createEffect, createMemo, createSignal } from "solid-js";
import { useWsClient } from "~/context/WsClient";
import { useQxEventApi } from "~/api/qxeventApi";
import { Button } from "~/components/ui/button";
import { Table, type TableColumn } from "~/components/ui/table";
import { ClassSelector } from "~/components/ClassSelector";
import RunDetailDialog from "~/components/RunDetailDialog";
import { ResultStatusBadge } from "~/components/ResultStatusBadge";
import type { ClassDef } from "~/lib/classDef";
import { createLiveRows } from "~/lib/reactive";
import { compareOptional, formatStartTime, fullName } from "~/lib/runnerEntry";
import { formatResultTime, isFinished, runStatus } from "~/lib/results";
import { applyRecChngToRuns, type RunRow } from "~/lib/runs";
import type { EventConfig } from "~/lib/eventConfig";
import type { EventRecord } from "~/schema/event-record-schema";
import type { RecChng } from "~/schema/rpc-sql-schema";
import type { Listen } from "~/lib/emitter";

export default function RunsTab(props: {
  eventId: number;
  eventConfig: () => EventConfig;
  eventRecord: () => EventRecord | undefined;
  workingStage: () => number | undefined;
  onRecchng: Listen<RecChng>;
}) {
  const api = useQxEventApi();
  const { status } = useWsClient();

  const [classDef, setClassDef] = createSignal<ClassDef | undefined>(undefined);
  // Classes are loaded again on stage change or reconnect, the memo avoids reloading the rows when the class stays the same.
  const classId = createMemo(() => classDef()?.id);

  const workingStage = () => props.workingStage();
  const live = createLiveRows({
    args: () => {
      const stage = workingStage();
      const id = classId();
      if (status() !== "Connected" || stage === undefined || id === undefined) return undefined;
      return { eventId: props.eventId, classId: id, stage };
    },
    load: ({ eventId, classId, stage }) => api.listClassRuns(eventId, classId, stage),
  });
  const runs = live.rows;

  // Only the ID is kept, so the open dialog follows the live changes of its run.
  const [detailRunId, setDetailRunId] = createSignal<number | undefined>(undefined);
  const detailRun = createMemo(() => {
    const id = detailRunId();
    return id === undefined ? undefined : runs().find(r => r.id === id);
  });
  // Forget a run that is gone, the dialog would open again if the run came back.
  createEffect(() => {
    if (detailRun() === undefined) setDetailRunId(undefined);
  });

  const stageStart = () => {
    const stage = workingStage();
    return stage === undefined ? undefined : props.eventConfig().stages[stage - 1]?.stageStart;
  };

  const runTime = (row: RunRow) => isFinished(row) ? row.timems : undefined;

  const columns: TableColumn<RunRow>[] = [
    {
      key: "starttimems",
      header: "Start",
      cell: (row) => formatStartTime(row.starttimems, stageStart()),
      sortFn: (a, b) => compareOptional(a.starttimems, b.starttimems),
      width: "100px",
    },
    {
      key: "name",
      header: "Name",
      cell: (row) => fullName(row.lastname, row.firstname),
      sortFn: (a, b) => fullName(a.lastname, a.firstname).localeCompare(fullName(b.lastname, b.firstname)),
    },
    {
      key: "registration",
      header: "Reg",
      cell: (row) => row.registration || "",
      sortFn: (a, b) => compareOptional(a.registration, b.registration),
      width: "120px",
    },
    {
      key: "siid",
      header: "SI",
      cell: (row) => row.siid || "",
      sortFn: (a, b) => compareOptional(a.siid, b.siid),
      width: "100px",
    },
    {
      key: "finishtimems",
      header: "Finish",
      cell: (row) => formatStartTime(row.finishtimems, stageStart()),
      sortFn: (a, b) => compareOptional(a.finishtimems, b.finishtimems),
      width: "100px",
    },
    {
      key: "timems",
      header: "Time",
      cell: (row) => isFinished(row) ? formatResultTime(row.timems) : "",
      sortFn: (a, b) => compareOptional(runTime(a), runTime(b)),
      align: "right",
      width: "80px",
    },
    {
      key: "status",
      header: "Status",
      cell: (row) => <ResultStatusBadge status={runStatus(row)} />,
      sortFn: (a, b) => compareOptional(runStatus(a), runStatus(b)),
      align: "center",
      width: "100px",
    },
  ];

  props.onRecchng(recchng => {
    const { rows, reload } = applyRecChngToRuns(runs(), recchng, workingStage(), classId());
    live.setRows(rows);
    if (reload) live.reload();
  });

  return (
    <div class="flex w-full flex-col items-center justify-center">
      <div class="w-full max-w-7xl space-y-4">
        <div class="flex items-center justify-between">
          <ClassSelector
            classDef={classDef}
            setClassDef={setClassDef}
            eventId={() => props.eventId}
            workingStage={workingStage}
          />
          <Button
            variant="outline"
            onClick={live.reload}
            disabled={live.loading() || classId() === undefined || status() !== "Connected"}
          >
            {live.loading() ? "Loading..." : "Refresh"}
          </Button>
        </div>

        {live.error() && (
          <div class="text-red-600 p-2 border border-red-300 rounded bg-red-50">
            Load runs error: {live.error()}
          </div>
        )}

        <div class="rounded-md table-border">
          <Table
            data={runs()}
            columns={columns}
            loading={live.loading()}
            emptyMessage="No runs found"
            variant="striped"
            sortable={true}
            globalFilter={true}
            onRowClick={(row: RunRow) => setDetailRunId(row.id)}
          />
        </div>

        {/* In Replica mode qxeventd forwards the change to the master DB in QuickEvent. */}
        <RunDetailDialog
          eventId={props.eventId}
          canEdit={["Master", "Replica"].includes(props.eventRecord()?.db_mode ?? "")}
          row={detailRun()}
          className={classDef()?.name}
          stageStart={stageStart()}
          onClose={() => setDetailRunId(undefined)}
        />
      </div>
    </div>
  );
}
