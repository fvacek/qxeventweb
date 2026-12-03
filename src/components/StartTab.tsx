import { createSignal, createMemo, Show } from "solid-js";

import { Button } from "~/components/ui/button";
import { Table, type TableColumn, type TableProps } from "~/components/ui/table";
import { showToast } from "~/components/ui/toast";
import { ClassSelector } from "~/components/ClassSelector";
import { createFreeStartGaps } from "~/components/freeStartGaps";
import { runTableColumns } from "~/components/runTableColumns";
import LateEntryDialog, { createLateEntryDialogController } from "~/components/LateEntryDialog";
import { useWsClient } from "~/context/WsClient";
import { useAuth } from "~/context/AuthContext";
import { useQxEventApi } from "~/api/qxeventApi";
import { applyRecChngToRuns, compareOptional, effectiveStartTime, sortByStartTime, type RunnerEntryRow } from "~/lib/runnerEntry";
import type { ClassDef } from "~/lib/classDef";
import { num } from "~/lib/recChng";
import { createDebounced, createLiveRows, errorMessage } from "~/lib/reactive";
import type { RecChng } from "~/schema/rpc-sql-schema";
import type { Listen } from "~/lib/emitter";
import type { EventConfig } from "~/lib/eventConfig";
import type { EventRecord } from "~/schema/event-record-schema";

const NEW_COMPETITOR_RELOAD_DELAY_MS = 1000;

function createRunColumns(args: {
  stageStart: () => Date | undefined;
  canEdit: (row: RunnerEntryRow) => boolean;
  onEditRun: (row: RunnerEntryRow) => void;
  showActions: boolean;
}): TableColumn<RunnerEntryRow>[] {
  const columns: TableColumn<RunnerEntryRow>[] = [
    {
      key: "run_id",
      header: "ID",
      cell: (row: RunnerEntryRow) => row.run?.run_id.toString() ?? "",
      sortable: true,
      sortFn: (a: RunnerEntryRow, b: RunnerEntryRow) => compareOptional(a.run?.run_id, b.run?.run_id),
      hidden: "hidden lg:table-cell",
    },
    ...runTableColumns(args.stageStart),
  ];
  if (!args.showActions) return columns;
  columns.push(
    {
      key: "actions",
      header: "Action",
      cell: (row: RunnerEntryRow) => {
        const canEditRun = args.canEdit(row);
        return (
          <Button size="sm" variant="outline"
            onClick={() => args.onEditRun(row)}
            disabled={!canEditRun}
            title={canEditRun ? "Edit" : "Only the change owner or an organizer can edit"}
          >
            Edit
          </Button>
        );
      },
      sortable: false,
      width: "1%",
    },
  );
  return columns;
}

function RunsTable(props: {
  stageStart: () => Date | undefined;
  rows: () => RunnerEntryRow[];
  loading: () => boolean;
  canEdit: (row: RunnerEntryRow) => boolean;
  onEditRun: (row: RunnerEntryRow) => void;
  showActions: () => boolean;
  renderGap: TableProps["renderGap"];
}) {
  const columns = createMemo(() => createRunColumns({
    stageStart: props.stageStart,
    canEdit: props.canEdit,
    onEditRun: props.onEditRun,
    showActions: props.showActions(),
  }));

  return (
    <div class="rounded-md table-border">
      <Table
        data={props.rows()}
        columns={columns()}
        loading={props.loading()}
        emptyMessage="No entries found"
        variant="striped"
        sortable={true}
        globalFilter={true}
        renderGap={props.renderGap}
      />
    </div>
  );
}

const StartTab = (props: {
  eventId: number,
  eventConfig: () => EventConfig,
  eventRecord: () => EventRecord | undefined,
  currentStage: () => number | undefined,
  workingStage: () => number | undefined,
  onRecchng: Listen<RecChng>,
  onNewLateEntrySaved?: () => void,
}) => {
  const { status } = useWsClient();
  const api = useQxEventApi();
  const { user } = useAuth();

  const [classDef, setClassDef] = createSignal<ClassDef | undefined>(undefined);
  // Classes are loaded again on stage change or reconnect, the memo avoids reloading the rows when the class stays the same.
  const classId = createMemo(() => classDef()?.id);

  const eventId = () => props.eventId;
  const currentStage = () => props.currentStage();
  const workingStage = () => props.workingStage();

  const runs = createLiveRows({
    args: () => {
      const stage = workingStage();
      const id = classId();
      if (status() !== "Connected" || stage === undefined || id === undefined) return undefined;
      return { eventId: eventId(), classId: id, stage };
    },
    load: ({ eventId, classId, stage }) => api.listRuns(eventId, classId, stage),
    onError: error => showToast({ title: "Reload table error", description: errorMessage(error), variant: "destructive" }),
  });
  const rows = runs.rows;

  const lateEntryDialog = createLateEntryDialogController({
    eventId,
    eventConfig: props.eventConfig,
    eventRecord: props.eventRecord,
    currentStage,
    workingStage,
    classDef,
    classRows: rows,
    onNewLateEntrySaved: props.onNewLateEntrySaved,
    updateErrorTitle: "Update run error",
  });

  // Live changes and pending late entries move the start times, so the loaded order is not enough.
  const sortedRows = createMemo(() => sortByStartTime(rows()));

  const renderFreeStarts = createFreeStartGaps<RunnerEntryRow>({
    classDef,
    slotRows: rows,
    startTime: effectiveStartTime,
    stageStart: lateEntryDialog.stageStart,
  });

  // A new competitor's runs arrive as separate inserts followed by updates (e.g. siId),
  // so the reload waits for them; further inserts postpone it again.
  const scheduleReload = createDebounced(runs.reload, NEW_COMPETITOR_RELOAD_DELAY_MS);

  props.onRecchng(recchng => {
    runs.setRows(applyRecChngToRuns(rows(), recchng, record => {
      const recordClassId = num(record?.classid);
      if (recordClassId !== undefined && recordClassId === classId()) scheduleReload();
    }));
  });

  return (
    <div class="flex w-full flex-col items-center justify-center">
      <div class="w-full max-w-7xl space-y-4">
        <div class="flex items-center justify-between">
          <ClassSelector classDef={classDef} setClassDef={setClassDef} eventId={eventId} workingStage={workingStage} />
          <div class="flex gap-2 justify-end">
            <Show when={user()?.email}>
              <Button onClick={lateEntryDialog.openNewEntryDialog} disabled={classId() === undefined || status() !== "Connected" || !lateEntryDialog.canEditRunRecords()}>New entry</Button>
            </Show>
            <Button variant="outline" onClick={runs.reload} disabled={runs.loading() || classId() === undefined || status() !== "Connected"}>
              {runs.loading() ? "Loading..." : "Refresh"}
            </Button>
          </div>
        </div>
        <RunsTable
          stageStart={lateEntryDialog.stageStart}
          rows={sortedRows}
          loading={runs.loading}
          canEdit={lateEntryDialog.canEdit}
          onEditRun={lateEntryDialog.openEditDialog}
          showActions={() => !!user()?.email}
          renderGap={renderFreeStarts}
        />

        <LateEntryDialog controller={lateEntryDialog} />
      </div>
    </div>
  );
};

export default StartTab;
