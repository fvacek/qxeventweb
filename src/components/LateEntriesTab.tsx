import { createMemo, createSignal } from "solid-js";

import { Button } from "~/components/ui/button";
import { FlexDropdown } from "~/components/ui/flexdropdown";
import { Table, type TableColumn } from "~/components/ui/table";
import { showToast } from "~/components/ui/toast";
import { runTableColumns } from "~/components/runTableColumns";
import LateEntryDialog, { createLateEntryDialogController } from "~/components/LateEntryDialog";
import { useWsClient } from "~/context/WsClient";
import { useAuth } from "~/context/AuthContext";
import { useQxEventApi } from "~/api/qxeventApi";
import { applyRecChngToLateEntries, compareOptional, type RunnerEntryRow } from "~/lib/runnerEntry";
import { createLiveRows, errorMessage } from "~/lib/reactive";
import { type RecChng, SqlOperation } from "~/schema/rpc-sql-schema";
import type { Listen } from "~/lib/emitter";
import type { EventConfig } from "~/lib/eventConfig";
import type { EventRecord } from "~/schema/event-record-schema";

type LateEntryStatusFilter = "Pending" | "Accepted" | "Rejected";

const STATUS_FILTERS: LateEntryStatusFilter[] = ["Pending", "Accepted", "Rejected"];

const ALL_OWNERS = "All owners";

function StatusIcon(props: { status?: string }) {
  switch (props.status) {
    case "Rejected":
      return (
        <span class="inline-flex size-6 items-center justify-center rounded-full bg-red-600 text-white text-sm font-bold" title="Rejected" aria-label="Rejected">
          R
        </span>
      );
    case "Accepted":
      return (
        <span class="inline-flex size-6 items-center justify-center rounded-full bg-green-600 text-white text-sm font-bold" title="Accepted" aria-label="Accepted">
          A
        </span>
      );
    case "Pending":
      return (
        <span class="inline-flex size-6 items-center justify-center rounded-full bg-orange-500 text-white text-sm font-bold" title="Pending" aria-label="Pending">
          P
        </span>
      );
    default:
      return <span class="text-muted-foreground">—</span>;
  }
}

function PaidIcon(props: { paid?: boolean }) {
  return props.paid
    ? (
      <span class="inline-flex size-6 items-center justify-center rounded-full bg-green-600 text-white text-sm font-bold" title="Paid" aria-label="Paid">
        ✓
      </span>
    )
    : <span class="text-muted-foreground" title="Unpaid" aria-label="Unpaid">—</span>;
}

function LateEntriesTable(props: {
  stageStart: () => Date | undefined;
  rows: () => RunnerEntryRow[];
  loading: () => boolean;
  canShowOwner: () => boolean;
  onEditRow: (row: RunnerEntryRow) => void;
}) {
  const columns = createMemo<TableColumn<RunnerEntryRow>[]>(() => [
    {
      key: "id",
      header: "ID",
      cell: (row: RunnerEntryRow) => row.change?.id.toString() ?? "",
      sortable: true,
      sortFn: (a: RunnerEntryRow, b: RunnerEntryRow) => compareOptional(a.change?.id, b.change?.id),
      width: "64px",
      hidden: "hidden lg:table-cell",
    },
    {
      key: "operation",
      header: "Op",
      cell: (row: RunnerEntryRow) => {
        const kind = row.change?.lateEntry.kind;
        const [label, icon] = kind?.DeleteEntry ? ["Delete", "✕"] : kind?.Update ? ["Change", "✎"] : ["New", "+"];
        return (
          <span class="inline-flex w-full justify-center">
            <span
              title={label}
              aria-label={label}
              class="inline-flex size-6 items-center justify-center rounded-md bg-highlight text-background text-lg font-bold"
            >
              {icon}
            </span>
          </span>
        );
      },
      width: "20px",
    },
    {
      key: "status",
      header: "St",
      cell: (row: RunnerEntryRow) => (
        <span class="inline-flex w-full justify-center">
          <StatusIcon status={row.change?.status} />
        </span>
      ),
      sortable: true,
      sortFn: (a: RunnerEntryRow, b: RunnerEntryRow) => compareOptional(a.change?.status, b.change?.status),
      width: "56px",
    },
    {
      key: "class_name",
      header: "Class",
      sortable: true,
      sortFn: (a: RunnerEntryRow, b: RunnerEntryRow) => compareOptional(a.class_name, b.class_name),
    },
    ...runTableColumns(props.stageStart),
    {
      key: "paid",
      header: "Paid",
      cell: (row: RunnerEntryRow) => (
        <span class="inline-flex w-full justify-center">
          <PaidIcon paid={row.change?.paid} />
        </span>
      ),
      sortable: true,
      sortFn: (a: RunnerEntryRow, b: RunnerEntryRow) => Number(a.change?.paid) - Number(b.change?.paid),
      width: "56px",
    },
    ...(props.canShowOwner() ? [{
      key: "owner",
      header: "Owner",
      cell: (row: RunnerEntryRow) => row.change?.user_id ?? "",
      sortable: true,
      sortFn: (a: RunnerEntryRow, b: RunnerEntryRow) => compareOptional(a.change?.user_id, b.change?.user_id),
    } satisfies TableColumn<RunnerEntryRow>] : []),
  ]);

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
        onRowClick={props.onEditRow}
      />
    </div>
  );
}

const LateEntriesTab = (props: {
  eventId: number;
  eventConfig: () => EventConfig;
  eventRecord: () => EventRecord | undefined;
  currentStage: () => number | undefined;
  workingStage: () => number | undefined;
  onRecchng: Listen<RecChng>;
}) => {
  const { status } = useWsClient();
  const api = useQxEventApi();
  const { user } = useAuth();

  const [statusFilter, setStatusFilter] = createSignal<LateEntryStatusFilter | undefined>("Pending");
  const [ownerFilter, setOwnerFilter] = createSignal<string | undefined>(undefined);

  const workingStage = () => props.workingStage();

  const lateEntryDialog = createLateEntryDialogController({
    eventId: () => props.eventId,
    eventConfig: props.eventConfig,
    eventRecord: props.eventRecord,
    currentStage: props.currentStage,
    workingStage,
  });
  const currentUserIsOrganizer = lateEntryDialog.isOrganizer;

  /** Owner whose late entries are shown, all of them (undefined) for an organizer. */
  const shownOwner = () => currentUserIsOrganizer() ? undefined : user()?.email ?? "";

  const live = createLiveRows({
    args: () => {
      const stage = workingStage();
      if (status() !== "Connected" || stage === undefined) return undefined;
      return { eventId: props.eventId, stage, ownerId: shownOwner() };
    },
    load: ({ eventId, stage, ownerId }) => api.listLateEntries(eventId, stage, ownerId),
    onError: error => showToast({ title: "Reload late entries error", description: errorMessage(error), variant: "destructive" }),
  });
  const rows = live.rows;

  const tableRows = () => {
    const status = statusFilter();
    const owner = currentUserIsOrganizer() ? ownerFilter() : undefined;
    return rows().filter(row =>
      (!status || row.change?.status === status) && (!owner || row.change?.user_id === owner));
  };

  /** Owners of the loaded late entries, the selected owner is kept even when none of its rows is left. */
  const ownerOptions = createMemo(() => {
    const owners = new Set(rows().flatMap(row => row.change?.user_id ? [row.change.user_id] : []));
    const selected = ownerFilter();
    if (selected) owners.add(selected);
    return [ALL_OWNERS, ...[...owners].sort()];
  });

  const selectStatusFilter = (filter: string) => {
    setStatusFilter(filter === "All" ? undefined : filter as LateEntryStatusFilter);
  };

  /**
   * The recchng of an inserted change has no run data and no class name, they are only filled
   * from other rows if any; fetch the complete row and replace the provisional one.
   */
  const fetchInsertedRow = async (changeId: number) => {
    const stage = workingStage();
    if (stage === undefined) return;
    try {
      const row = await api.getLateEntry(props.eventId, stage, shownOwner(), changeId);
      live.setRows(prev => row
        ? prev.map(r => r.change?.id === changeId ? row : r)
        : prev.filter(r => r.change?.id !== changeId));
    } catch (error) {
      console.warn(`Fetch of late entry ${changeId} failed:`, error);
    }
  };

  props.onRecchng(recchng => {
    live.setRows(prev => applyRecChngToLateEntries(prev, recchng, shownOwner()));
    if (recchng.table === "qxchanges" && recchng.op === SqlOperation.Insert && typeof recchng.id === "number") {
      void fetchInsertedRow(recchng.id);
    }
  });

  return (
    <div class="flex w-full flex-col items-center justify-center">
      <h1 class="mt-7 mb-7 text-3xl font-bold">Late Entries</h1>
      <div class="w-full max-w-7xl space-y-4">
        <div class="flex items-center justify-end">
          <div class="flex gap-2 justify-end">
            {currentUserIsOrganizer() && (
              <FlexDropdown
                value={ownerFilter() ?? ALL_OWNERS}
                options={ownerOptions()}
                onSelect={owner => setOwnerFilter(owner === ALL_OWNERS ? undefined : owner)}
                disabled={status() !== "Connected"}
                variant="outline"
                size="sm"
              />
            )}
            <FlexDropdown
              value={statusFilter() ?? "All"}
              options={["All", ...STATUS_FILTERS]}
              onSelect={selectStatusFilter}
              disabled={status() !== "Connected"}
              variant="outline"
              size="sm"
            />
            <Button variant="outline" onClick={live.reload} disabled={live.loading() || status() !== "Connected"}>
              {live.loading() ? "Loading..." : "Refresh"}
            </Button>
          </div>
        </div>

        <LateEntriesTable
          stageStart={lateEntryDialog.stageStart}
          rows={tableRows}
          loading={live.loading}
          canShowOwner={currentUserIsOrganizer}
          onEditRow={lateEntryDialog.openEditDialog}
        />

        <LateEntryDialog controller={lateEntryDialog} />
      </div>
    </div>
  );
};

export default LateEntriesTab;
