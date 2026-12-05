import { createEffect, createMemo, createSignal, createUniqueId, For, on, Show, type JSX } from "solid-js";
import { Button } from "~/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "~/components/ui/dialog";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "~/components/ui/tabs";
import { TextField, TextFieldErrorMessage, TextFieldInput, TextFieldLabel } from "~/components/ui/text-field";
import { showToast } from "~/components/ui/toast";
import { ResultStatusBadge } from "~/components/ResultStatusBadge";
import { RegistrationSearch } from "~/components/RegistrationSearch";
import { useQxEventApi, type Registration } from "~/api/qxeventApi";
import { errorMessage } from "~/lib/reactive";
import { compareOptional, formatStartTime, fullName } from "~/lib/runnerEntry";
import { runStatus } from "~/lib/results";
import { applyRunEdit, NEW_RUN_ROW, RUN_EDIT_FLAGS, runFieldText, type NewRunTarget, type RunEdit, type RunEditFlag, type RunEditResult, type RunTextField } from "~/lib/runEdit";
import { CARD_FLAGS, cardRentStatus, type RunRow } from "~/lib/runs";
import { isRecordEmpty } from "~/lib/utils";

const FLAG_LABELS: Record<RunEditFlag, string> = {
  isrunning: "Running",
  disqualifiedbyorganizer: "Disqualified by organizer",
  mispunch: "Mispunch",
  badcheck: "Bad check",
  notstart: "Did not start",
  notfinish: "Did not finish",
  overtime: "Over time",
  notcompeting: "Not competing",
  cardlent: "Rented (or rent requested)",
  cardreturned: "Returned",
};

const NO_EDIT: RunEdit = { text: {}, flags: {} };

function DetailItem(props: { label: string; children: JSX.Element }) {
  return (
    <div class="flex items-center justify-between gap-3 py-1">
      <dt class="text-muted-foreground">{props.label}</dt>
      <dd class="text-right font-medium">{props.children}</dd>
    </div>
  );
}

/**
 * Detail of a run, open while `row` or `newRun` is set; with `newRun` a new competitor and their runs in all the stages are created.
 * The competitor's runs in all the stages are edited in a tab per stage. Fields not edited follow the live changes of the row,
 * the runs of the other stages are loaded on opening.
 */
export default function RunDetailDialog(props: {
  eventId: number;
  row: RunRow | undefined;
  newRun?: NewRunTarget;
  className: string | undefined;
  /** Stage of `row`, the tab opened first. */
  stageId: number;
  stageCount: number;
  stageStart: (stageId: number) => Date | undefined;
  /** Free start times of the class in `stageId` in msec since the stage start, the start is typed in when undefined. */
  startSlots: number[] | undefined;
  /** SI numbers in the event's table of rented cards. */
  rentedCards: Set<number>;
  canEdit: boolean;
  onClose: () => void;
}) {
  const api = useQxEventApi();
  /** Edits by stage ID, the competitor fields are in the edit of the dialog's stage. */
  const [edits, setEdits] = createSignal<Record<number, RunEdit>>({});
  const [tab, setTab] = createSignal("");
  /** The competitor's runs in the other stages, by stage ID. */
  const [stageRuns, setStageRuns] = createSignal(new Map<number, RunRow>());
  const [stageRunsLoading, setStageRunsLoading] = createSignal(false);
  const [stageRunsError, setStageRunsError] = createSignal<string | undefined>(undefined);
  let stageRunsRequest = 0;
  const [saving, setSaving] = createSignal(false);
  const [deleting, setDeleting] = createSignal(false);

  /** Competitor already created for the new run, set when the save failed after that. */
  let createdCompetitorId: number | undefined;
  /** IDs of their runs already created, by stage. */
  const createdRunIds = new Map<number, number>();

  const openRow = () => props.newRun ? NEW_RUN_ROW : props.row;
  // The last row stays shown while the dialog is closing.
  const shownRow = createMemo<RunRow | undefined>(prev => openRow() ?? prev);
  const isNew = () => shownRow() === NEW_RUN_ROW;
  const stages = () => Array.from({ length: Math.max(props.stageCount, props.stageId) }, (_, i) => i + 1);

  createEffect(on(() => openRow()?.id, id => {
    if (id === undefined) return;
    setEdits({});
    setTab(String(props.stageId));
    createdCompetitorId = undefined;
    createdRunIds.clear();
    setStageRuns(new Map());
    setStageRunsError(undefined);
    const request = ++stageRunsRequest;
    const row = props.row;
    const load = !props.newRun && row && stages().length > 1;
    setStageRunsLoading(!!load);
    if (!load) return;
    api.listCompetitorRuns(props.eventId, row.competitor_id)
      .then(runs => { if (request === stageRunsRequest) setStageRuns(runs); })
      .catch(error => { if (request === stageRunsRequest) setStageRunsError(errorMessage(error)); })
      .finally(() => { if (request === stageRunsRequest) setStageRunsLoading(false); });
  }));

  const editOf = (stageId: number) => edits()[stageId] ?? NO_EDIT;
  const updateEdit = (stageId: number, update: (prev: RunEdit) => RunEdit) =>
    setEdits(prev => ({ ...prev, [stageId]: update(prev[stageId] ?? NO_EDIT) }));

  /** Result of the dialog's stage, with the competitor fields. */
  const result = createMemo(() => {
    const row = shownRow();
    return row && applyRunEdit(row, editOf(props.stageId), props.stageStart(props.stageId));
  });

  /** The run edited in the stage's tab before the edit, undefined when the competitor has none there. */
  const stageRow = (stageId: number): RunRow | undefined => {
    if (stageId === props.stageId) return shownRow();
    if (!isNew()) return stageRuns().get(stageId);
    // Like in QuickEvent, the new competitor's runs share the SI and its rent unless edited in the stage.
    const main = result()?.row;
    return { ...NEW_RUN_ROW, siid: main?.siid, cardlent: main?.cardlent };
  };

  const results = createMemo(() => new Map<number, RunEditResult | undefined>(stages().map(stageId => {
    if (stageId === props.stageId) return [stageId, result()];
    const row = stageRow(stageId);
    return [stageId, row && applyRunEdit(row, editOf(stageId), props.stageStart(stageId))];
  })));
  const resultOf = (stageId: number) => results().get(stageId);

  /** Follows also the SI being edited. */
  const inRentTable = (stageId: number) => {
    const siid = resultOf(stageId)?.row.siid;
    return siid !== undefined && props.rentedCards.has(siid);
  };
  const stageHasErrors = (stageId: number) => Object.keys(resultOf(stageId)?.errors ?? {}).length > 0;
  const stageIsChanged = (stageId: number) => {
    const change = resultOf(stageId)?.change;
    return change !== undefined && !(isRecordEmpty(change.run) && isRecordEmpty(change.competitor));
  };
  const hasErrors = () => stages().some(stageHasErrors);
  const isChanged = () => stages().some(stageIsChanged);
  const disabled = () => !props.canEdit || saving() || deleting();
  const hasName = () => !!(result()?.row.lastname || result()?.row.firstname);
  const canSave = () => !disabled() && isChanged() && !hasErrors() && (!isNew() || hasName());

  const setText = (stageId: number, field: RunTextField, value: string) => updateEdit(stageId, prev => {
    const text = { ...prev.text, [field]: value };
    // The run time is computed again from the new start and finish.
    if (field === "starttimems" || field === "finishtimems") delete text.timems;
    return { ...prev, text };
  });
  const setFlag = (stageId: number, flag: RunEditFlag, value: boolean) =>
    updateEdit(stageId, prev => ({ ...prev, flags: { ...prev.flags, [flag]: value } }));

  /** Fills the runner found in the registrations, the fields can be edited then. */
  const fillRegistration = (found: Registration) => updateEdit(props.stageId, prev => ({
    ...prev,
    text: {
      ...prev.text,
      registration: found.registration ?? "",
      firstname: found.firstname ?? "",
      lastname: found.lastname ?? "",
      siid: found.siid ? found.siid.toString() : "",
    },
  }));

  const saveNew = async (target: NewRunTarget) => {
    const change = result()?.change;
    if (!change) return;
    setSaving(true);
    try {
      // When a later call fails, the repeated save must not create the same records again.
      if (createdCompetitorId === undefined) {
        createdCompetitorId = await api.insertCompetitor(props.eventId, target.classId, change.competitor);
      } else {
        // All the fields, one filled in the failed save may be cleared now.
        const { lastname, firstname, registration } = change.competitor;
        await api.updateCompetitor(props.eventId, createdCompetitorId, { lastname, firstname, registration });
      }
      // Like in QuickEvent, the competitor has a run in every stage, the SI and its rent are common to all of them unless edited.
      const main = result()?.row;
      const common = { siid: main?.siid, cardlent: main?.cardlent ?? false };
      for (let stageId = 1; stageId <= target.stageCount; stageId++) {
        if (stageId === target.stageId) continue;
        const run = { ...common, ...resultOf(stageId)?.change.run };
        const runId = createdRunIds.get(stageId);
        if (runId === undefined) {
          createdRunIds.set(stageId, await api.insertRun(props.eventId, createdCompetitorId, stageId, run));
        } else {
          await api.updateRun(props.eventId, runId, run);
        }
      }
      // The edited run is the last one, so it never has to be updated by a repeated save.
      await api.insertRun(props.eventId, createdCompetitorId, target.stageId, change.run);
      showToast({ title: "Competitor created" });
      props.onClose();
    } catch (error) {
      const description = createdCompetitorId === undefined
        ? errorMessage(error)
        : `The competitor was created, but not all their runs, save again to finish it. ${errorMessage(error)}`;
      showToast({ title: "Create competitor error", description, variant: "destructive" });
    } finally {
      setSaving(false);
    }
  };

  const save = async (e: SubmitEvent) => {
    e.preventDefault();
    if (props.newRun) {
      if (canSave()) await saveNew(props.newRun);
      return;
    }
    const row = props.row;
    const change = result()?.change;
    if (!row || !change || !canSave()) return;
    // The dialog's stage last, the dialog closes when its run is gone.
    const runChanges = [...stages().filter(stageId => stageId !== props.stageId), props.stageId]
      .map(stageId => resultOf(stageId))
      .filter(stageResult => stageResult !== undefined && !isRecordEmpty(stageResult.change.run));
    setSaving(true);
    try {
      // Separate calls, when one fails, the dialog stays open and the save can be repeated.
      if (!isRecordEmpty(change.competitor)) await api.updateCompetitor(props.eventId, row.competitor_id, change.competitor);
      for (const stageResult of runChanges) await api.updateRun(props.eventId, stageResult!.row.id, stageResult!.change.run);
      showToast({ title: runChanges.length > 1 ? "Runs updated" : "Run updated" });
      // The run may be gone and another one opened meanwhile.
      if (props.row?.id === row.id) props.onClose();
    } catch (error) {
      showToast({ title: "Update run error", description: errorMessage(error), variant: "destructive" });
    } finally {
      setSaving(false);
    }
  };

  /** Deletes the competitor with their runs in all the stages, like QuickEvent does. */
  const deleteCompetitor = async () => {
    const row = props.row;
    if (!row || disabled()) return;
    const name = fullName(row.lastname, row.firstname) || "this competitor";
    if (!confirm(`Are you sure you want to delete ${name} and their runs in all the stages?\n\nThis action cannot be undone.`)) return;
    setDeleting(true);
    try {
      const runIds = await api.listCompetitorRunIds(props.eventId, row.competitor_id);
      // The shown run is the last one, the dialog closes when it is gone and the delete could not be repeated.
      for (const runId of [...runIds.filter(id => id !== row.id), row.id]) await api.deleteRun(props.eventId, runId);
      await api.deleteCompetitor(props.eventId, row.competitor_id);
      showToast({ title: "Competitor deleted" });
      // Another run may be opened meanwhile.
      if (props.row?.id === row.id) props.onClose();
    } catch (error) {
      showToast({ title: "Delete competitor error", description: `Some of their runs may be already deleted. ${errorMessage(error)}`, variant: "destructive" });
    } finally {
      setDeleting(false);
    }
  };

  const fieldText = (stageId: number, field: RunTextField) => {
    const edited = editOf(stageId).text[field];
    if (edited !== undefined) return edited;
    // The edited row, so the computed run time is shown.
    const row = resultOf(stageId)?.row;
    return row ? runFieldText(row, field, props.stageStart(stageId)) : "";
  };

  const Field = (p: { stageId: number; field: RunTextField; label: string; type?: "text" | "number"; placeholder?: string; disabled?: boolean }) => {
    return (
      <TextField
        value={fieldText(p.stageId, p.field)}
        onChange={(value: string) => setText(p.stageId, p.field, value)}
        disabled={disabled() || p.disabled}
        validationState={resultOf(p.stageId)?.errors[p.field] ? "invalid" : "valid"}
      >
        <TextFieldLabel>{p.label}</TextFieldLabel>
        <TextFieldInput type={p.type ?? "text"} min={p.type === "number" ? 1 : undefined} placeholder={p.placeholder} autocomplete="off" />
        <TextFieldErrorMessage>{resultOf(p.stageId)?.errors[p.field]}</TextFieldErrorMessage>
      </TextField>
    );
  };

  const FlagCheckbox = (p: { stageId: number; flag: RunEditFlag }) => (
    <label class="flex items-center gap-2">
      <input
        type="checkbox"
        checked={resultOf(p.stageId)?.row[p.flag] ?? false}
        onChange={(e) => setFlag(p.stageId, p.flag, e.currentTarget.checked)}
      />
      {FLAG_LABELS[p.flag]}
    </label>
  );

  /** Texts of the offered start times, the run's own original and edited ones are always there, even if off-grid. */
  const startOptions = createMemo(() => {
    const times = [...props.startSlots ?? [], shownRow()?.starttimems, result()?.row.starttimems]
      .filter(time => time !== undefined)
      .sort(compareOptional);
    return [...new Set(times.map(time => formatStartTime(time, props.stageStart(props.stageId))))].filter(text => text);
  });

  /** Start of the dialog's stage chosen from the free start times. */
  const StartSelect = () => {
    const id = createUniqueId();
    return (
      <div class="flex flex-col gap-1">
        <label for={id} class="text-sm font-medium leading-none">Start</label>
        <select
          id={id}
          class="h-10 w-full rounded-md border border-border bg-input px-3 py-2 text-sm disabled:cursor-not-allowed disabled:opacity-50"
          onChange={(e) => setText(props.stageId, "starttimems", e.currentTarget.value)}
          disabled={disabled() || !props.stageStart(props.stageId)}
        >
          <option value="" selected={fieldText(props.stageId, "starttimems") === ""}>—</option>
          <For each={startOptions()}>
            {(text) => <option value={text} selected={fieldText(props.stageId, "starttimems") === text}>{text}</option>}
          </For>
        </select>
      </div>
    );
  };

  /** Run fields of the stage, the competitor has to have a run there. */
  const StagePanel = (p: { stageId: number; row: RunRow }) => {
    const stageResult = () => resultOf(p.stageId)?.row ?? p.row;
    const noStageStart = () => !props.stageStart(p.stageId);
    return (
      <div class="space-y-4">
        <div class="grid grid-cols-2 gap-3">
          <Field stageId={p.stageId} field="siid" label="SI" type="number" />
          <Show
            when={p.stageId === props.stageId && props.startSlots}
            fallback={<Field stageId={p.stageId} field="starttimems" label="Start" placeholder="hh:mm:ss" disabled={noStageStart()} />}
          >
            <StartSelect />
          </Show>
          <Field stageId={p.stageId} field="finishtimems" label="Finish" placeholder="hh:mm:ss" disabled={noStageStart()} />
          <Field stageId={p.stageId} field="timems" label="Time" placeholder="m:ss" />
        </div>

        <fieldset class="grid grid-cols-2 gap-2 text-sm" disabled={disabled()}>
          <legend class="mb-2 font-medium">Flags</legend>
          <For each={RUN_EDIT_FLAGS}>
            {(flag) => <FlagCheckbox stageId={p.stageId} flag={flag} />}
          </For>
        </fieldset>

        <fieldset class="grid grid-cols-2 gap-2 text-sm" disabled={disabled()}>
          <legend class="mb-2 font-medium">Card flags</legend>
          <For each={CARD_FLAGS}>
            {(flag) => <FlagCheckbox stageId={p.stageId} flag={flag} />}
          </For>
          <label class="flex items-center gap-2 text-muted-foreground">
            <input type="checkbox" checked={inRentTable(p.stageId)} disabled />
            In rent table
          </label>
        </fieldset>

        <dl class="grid grid-cols-2 gap-x-6 text-sm">
          <DetailItem label="Status">
            <Show when={runStatus(stageResult())} fallback="—">
              {(status) => <ResultStatusBadge status={status()} />}
            </Show>
          </DetailItem>
          {/*<DetailItem label="Card">{cardRentStatus(stageResult(), inRentTable(p.stageId))}</DetailItem>*/}
          <Show when={!isNew()}>
            <DetailItem label="Run ID">{p.row.id}</DetailItem>
          </Show>
        </dl>
      </div>
    );
  };

  return (
    <Dialog open={openRow() !== undefined} onOpenChange={(open) => { if (!open && !(isNew() && saving())) props.onClose(); }}>
      <DialogContent class="max-w-md">
        <Show when={shownRow()}>
          {(row) => (
            <form class="space-y-4" onSubmit={save}>
              <DialogHeader>
                <DialogTitle>{isNew() ? "New entry" : fullName(row().lastname, row().firstname) || "Run detail"}</DialogTitle>
              </DialogHeader>

              <Show when={!props.canEdit}>
                <p class="text-sm text-muted-foreground">
                  Read-only, runs can be edited here only when the event database mode is Master or Replica.
                </p>
              </Show>

              <Show when={isNew()}>
                <RegistrationSearch eventId={props.eventId} disabled={disabled()} onSelect={fillRegistration} />
              </Show>

              <div class="grid grid-cols-2 gap-3">
                <Field stageId={props.stageId} field="lastname" label="Last name" />
                <Field stageId={props.stageId} field="firstname" label="First name" />
                <Field stageId={props.stageId} field="registration" label="Registration" />
              </div>

              <Tabs value={tab()} onChange={setTab}>
                <Show when={stages().length > 1}>
                  <TabsList class="flex h-auto w-full flex-wrap justify-start">
                    <For each={stages()}>
                      {(stageId) => (
                        <TabsTrigger
                          value={String(stageId)}
                          class={stageHasErrors(stageId) ? "text-red-600" : undefined}
                          title={stageIsChanged(stageId) ? "Changed" : undefined}
                        >
                          Stage {stageId}{stageIsChanged(stageId) ? " *" : ""}
                        </TabsTrigger>
                      )}
                    </For>
                  </TabsList>
                </Show>
                <For each={stages()}>
                  {(stageId) => (
                    <TabsContent value={String(stageId)} class="mt-4">
                      <Show
                        when={stageRow(stageId)}
                        fallback={
                          <p class="text-sm text-muted-foreground">
                            {stageRunsLoading() ? "Loading..." : stageRunsError() ? `Load runs error: ${stageRunsError()}` : "No run in this stage."}
                          </p>
                        }
                      >
                        {(stageRun) => <StagePanel stageId={stageId} row={stageRun()} />}
                      </Show>
                    </TabsContent>
                  )}
                </For>
              </Tabs>

              <dl class="grid grid-cols-2 gap-x-6 text-sm">
                <DetailItem label="Class">{props.className || "—"}</DetailItem>
                <Show when={!isNew()}>
                  <DetailItem label="Competitor ID">{row().competitor_id}</DetailItem>
                </Show>
              </dl>

              <DialogFooter>
                <Button variant="outline" onClick={props.onClose} disabled={isNew() && saving()}>{props.canEdit ? "Cancel" : "Close"}</Button>
                <Show when={props.canEdit && !isNew()}>
                  <Button variant="destructive" onClick={deleteCompetitor} disabled={disabled()}>
                    {deleting() ? "Deleting..." : "Delete"}
                  </Button>
                </Show>
                <Show when={props.canEdit}>
                  <Button type="submit" disabled={!canSave()}>{saving() ? "Saving..." : "Save"}</Button>
                </Show>
              </DialogFooter>
            </form>
          )}
        </Show>
      </DialogContent>
    </Dialog>
  );
}
