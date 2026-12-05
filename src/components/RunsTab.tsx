import { createEffect, createMemo, createSignal, For, Show } from "solid-js";
import { useWsClient } from "~/context/WsClient";
import { useQxEventApi } from "~/api/qxeventApi";
import { Button } from "~/components/ui/button";
import { Table, type TableColumn } from "~/components/ui/table";
import { showToast } from "~/components/ui/toast";
import { ClassSelector } from "~/components/ClassSelector";
import { createFreeStartGaps } from "~/components/freeStartGaps";
import PrintResultsDialog from "~/components/PrintResultsDialog";
import RunDetailDialog from "~/components/RunDetailDialog";
import { createStartTimeDrag } from "~/components/startTimeDrag";
import { ResultStatusBadge } from "~/components/ResultStatusBadge";
import { freeStartSlots, type ClassDef } from "~/lib/classDef";
import { createDebounced, createLiveRows, errorMessage } from "~/lib/reactive";
import { compareOptional, formatStartTime, fullName } from "~/lib/runnerEntry";
import { formatResultTime, isFinished, runStatus } from "~/lib/results";
import type { NewRunTarget } from "~/lib/runEdit";
import { applyRecChngToRuns, type RunRow } from "~/lib/runs";
import { eventDate, eventName, type EventConfig } from "~/lib/eventConfig";
import type { EventRecord } from "~/schema/event-record-schema";
import type { RecChng } from "~/schema/rpc-sql-schema";
import type { Listen } from "~/lib/emitter";

// A new competitor's runs arrive as separate inserts, so the reload waits for them.
const RUNS_RELOAD_DELAY_MS = 500;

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

  const rented = createLiveRows({
    args: () => status() === "Connected" ? { eventId: props.eventId } : undefined,
    load: ({ eventId }) => api.listRentedCards(eventId),
    onError: error => showToast({ title: "Load rented cards error", description: errorMessage(error), variant: "destructive" }),
  });
  const rentedCards = createMemo(() => new Set(rented.rows()));
  const inRentTable = (row: RunRow) => row.siid !== undefined && rentedCards().has(row.siid);

  const cardBadges = (row: RunRow) => [
    { shown: row.cardlent, label: "REN", title: "Rented (or rent requested)", class: "status-warn" },
    { shown: inRentTable(row), label: "CT", title: "Card in rent table", class: "status-warn" },
    { shown: row.cardreturned, label: "RET", title: "Returned", class: "status-ok" },
  ].filter(badge => badge.shown);

  /** Rented cards still to be returned sort first, then the returned ones, runs without a card flag last. */
  const cardFlagsOrder = (row: RunRow) => row.cardreturned ? 1 : row.cardlent || inRentTable(row) ? 0 : undefined;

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

  // In Replica mode qxeventd forwards the change to the master DB in QuickEvent.
  const canEdit = () => ["Master", "Replica"].includes(props.eventRecord()?.db_mode ?? "");

  // The class and stage are kept from the opening, they may be loaded again while the dialog is open.
  const [newRun, setNewRun] = createSignal<NewRunTarget | undefined>(undefined);
  const openNewRun = () => {
    const cd = classDef();
    const stageId = workingStage();
    if (cd && stageId !== undefined) setNewRun({ classId: cd.id, className: cd.name, stageId, stageCount: props.eventConfig().stageCount });
    rented.reload();
  };

  const stageStart = () => {
    const stage = newRun()?.stageId ?? workingStage();
    return stage === undefined ? undefined : props.eventConfig().stages[stage - 1]?.stageStart;
  };

  /** Start times offered in the dialog, undefined when the class has no start interval. */
  const startSlots = createMemo(() => {
    const cd = classDef();
    if (!cd?.interval) return undefined;
    // The loaded class or stage may have changed since the new entry was opened.
    const target = newRun();
    if (target && (target.classId !== cd.id || target.stageId !== workingStage())) return undefined;
    const id = detailRunId();
    return freeStartSlots(cd, runs().filter(r => r.isrunning && r.id !== id).map(r => r.starttimems));
  });

  const startDrag = createStartTimeDrag({
    eventId: () => props.eventId,
    runs,
    freeSlots: () => {
      const cd = classDef();
      return cd ? freeStartSlots(cd, runs().filter(r => r.isrunning).map(r => r.starttimems)) : [];
    },
    enabled: () => canEdit() && status() === "Connected" && !live.loading(),
    reload: live.reload,
  });

  const renderFreeStarts = createFreeStartGaps<RunRow>({
    classDef,
    // A not running competitor does not hold a slot.
    slotRows: () => runs().filter(r => r.isrunning),
    startTime: row => row.starttimems,
    stageStart,
    dropProps: slot => startDrag.dropProps({ slot }),
  });

  const runTime = (row: RunRow) => isFinished(row) ? row.timems : undefined;

  const columns: TableColumn<RunRow>[] = [
    {
      key: "isrunning",
      header: "Running",
      cell: (row) => row.isrunning ? "✓" : "",
      sortFn: (a, b) => Number(b.isrunning) - Number(a.isrunning),
      align: "center",
      width: "100px",
    },
    {
      key: "starttimems",
      header: "Start",
      cell: (row) => (
        <Show when={startDrag.canDrag(row)} fallback={formatStartTime(row.starttimems, stageStart())}>
          <span
            {...startDrag.dragProps(row)}
            draggable={true}
            class="cursor-grab"
            title="Drag to another run to swap the start times, or to a free start"
          >
            {formatStartTime(row.starttimems, stageStart()) || "—"}
          </span>
        </Show>
      ),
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
      key: "cardflags",
      header: "Card flags",
      cell: (row) => (
        <div class="flex gap-1">
          <For each={cardBadges(row)}>
            {(badge) => (
              <span class={`rounded px-1 text-xs font-semibold ${badge.class}`} title={badge.title}>
                {badge.label}
              </span>
            )}
          </For>
        </div>
      ),
      sortFn: (a, b) => compareOptional(cardFlagsOrder(a), cardFlagsOrder(b)),
      width: "130px",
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

  const [printOpen, setPrintOpen] = createSignal(false);

  const scheduleReload = createDebounced(live.reload, RUNS_RELOAD_DELAY_MS);

  props.onRecchng(recchng => {
    if (recchng.table.toLowerCase() === "lentcards") rented.reload();
    const { rows, reload } = applyRecChngToRuns(runs(), recchng, workingStage(), classId());
    live.setRows(rows);
    if (reload) scheduleReload();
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
          <div class="flex gap-2 justify-end">
            <Button onClick={openNewRun} disabled={!canEdit() || classId() === undefined || status() !== "Connected"}>
              New entry
            </Button>
            <Button variant="outline" onClick={() => setPrintOpen(true)} disabled={workingStage() === undefined || status() !== "Connected"}>
              Print results
            </Button>
            <Button
              variant="outline"
              onClick={() => {
                live.reload();
                rented.reload();
              }}
              disabled={live.loading() || classId() === undefined || status() !== "Connected"}
            >
              {live.loading() ? "Loading..." : "Refresh"}
            </Button>
          </div>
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
            onRowClick={(row: RunRow) => {
              setDetailRunId(row.id);
              // Changes of the rent table may come without recchng.
              rented.reload();
            }}
            rowProps={(row: RunRow) => startDrag.dropProps({ runId: row.id })}
            renderGap={renderFreeStarts}
          />
        </div>

        <PrintResultsDialog
          open={printOpen()}
          onClose={() => setPrintOpen(false)}
          eventId={props.eventId}
          stage={workingStage()}
          stageCount={props.eventConfig().stageCount}
          eventName={eventName(props.eventConfig(), props.eventRecord())}
          eventDate={eventDate(props.eventConfig(), props.eventRecord())}
        />

        <RunDetailDialog
          eventId={props.eventId}
          canEdit={canEdit()}
          row={detailRun()}
          newRun={newRun()}
          className={newRun()?.className ?? classDef()?.name}
          stageId={newRun()?.stageId ?? workingStage() ?? 1}
          stageCount={newRun()?.stageCount ?? props.eventConfig().stageCount}
          stageStart={stageId => props.eventConfig().stages[stageId - 1]?.stageStart}
          startSlots={startSlots()}
          rentedCards={rentedCards()}
          onClose={() => {
            setDetailRunId(undefined);
            setNewRun(undefined);
          }}
        />
      </div>
    </div>
  );
}
