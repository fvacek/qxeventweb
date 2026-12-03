import { createEffect, createMemo, createSignal, createUniqueId, For, on, Show, type JSX } from "solid-js";
import { Button } from "~/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "~/components/ui/dialog";
import { TextField, TextFieldErrorMessage, TextFieldInput, TextFieldLabel } from "~/components/ui/text-field";
import { showToast } from "~/components/ui/toast";
import { ResultStatusBadge } from "~/components/ResultStatusBadge";
import { useQxEventApi } from "~/api/qxeventApi";
import { errorMessage } from "~/lib/reactive";
import { compareOptional, formatStartTime, fullName } from "~/lib/runnerEntry";
import { runStatus } from "~/lib/results";
import { applyRunEdit, NEW_RUN_ROW, RUN_EDIT_FLAGS, runFieldText, type NewRunTarget, type RunEdit, type RunEditFlag, type RunTextField } from "~/lib/runEdit";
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

/** Detail of a run, open while `row` or `newRun` is set; with `newRun` a new competitor and their runs in all the stages are created. Fields not edited follow the live changes of the row. */
export default function RunDetailDialog(props: {
  eventId: number;
  row: RunRow | undefined;
  newRun?: NewRunTarget;
  className: string | undefined;
  stageStart: Date | undefined;
  /** Free start times of the class in msec since the stage start, the start is typed in when undefined. */
  startSlots: number[] | undefined;
  canEdit: boolean;
  onClose: () => void;
}) {
  const api = useQxEventApi();
  const [edit, setEdit] = createSignal<RunEdit>(NO_EDIT);
  const [saving, setSaving] = createSignal(false);
  const [deleting, setDeleting] = createSignal(false);

  /** Loaded on every opening, so the rent status follows also the SI being edited. */
  const [rentedCards, setRentedCards] = createSignal<Set<number>>(new Set());
  const loadRentedCards = async () => {
    try {
      setRentedCards(await api.listRentedCards(props.eventId));
    } catch (error) {
      showToast({ title: "Load rented cards error", description: errorMessage(error), variant: "destructive" });
    }
  };

  const [loadingRegistration, setLoadingRegistration] = createSignal(false);
  /** Competitor already created for the new run, set when the save failed after that. */
  let createdCompetitorId: number | undefined;
  /** IDs of their runs already created, by stage. */
  const createdRunIds = new Map<number, number>();

  const openRow = () => props.newRun ? NEW_RUN_ROW : props.row;
  // The last row stays shown while the dialog is closing.
  const shownRow = createMemo<RunRow | undefined>(prev => openRow() ?? prev);
  const isNew = () => shownRow() === NEW_RUN_ROW;
  createEffect(on(() => openRow()?.id, id => {
    if (id === undefined) return;
    setEdit(NO_EDIT);
    createdCompetitorId = undefined;
    createdRunIds.clear();
    void loadRentedCards();
  }));

  const result = createMemo(() => {
    const row = shownRow();
    return row && applyRunEdit(row, edit(), props.stageStart);
  });
  const inRentTable = () => {
    const siid = result()?.row.siid;
    return siid !== undefined && rentedCards().has(siid);
  };
  const hasErrors = () => Object.keys(result()?.errors ?? {}).length > 0;
  const isChanged = () => {
    const change = result()?.change;
    return change !== undefined && !(isRecordEmpty(change.run) && isRecordEmpty(change.competitor));
  };
  const disabled = () => !props.canEdit || saving() || deleting();
  const hasName = () => !!(result()?.row.lastname || result()?.row.firstname);
  const canSave = () => !disabled() && !loadingRegistration() && isChanged() && !hasErrors() && (!isNew() || hasName());

  const setText = (field: RunTextField, value: string) => setEdit(prev => {
    const text = { ...prev.text, [field]: value };
    // The run time is computed again from the new start and finish.
    if (field === "starttimems" || field === "finishtimems") delete text.timems;
    return { ...prev, text };
  });
  const setFlag = (flag: RunEditFlag, value: boolean) =>
    setEdit(prev => ({ ...prev, flags: { ...prev.flags, [flag]: value } }));

  const registrationText = () => edit().text.registration?.trim().toUpperCase() ?? "";

  /** Fills the runner found by the registration, the fields can be edited then. */
  const loadRegistration = async () => {
    const target = props.newRun;
    const registration = registrationText();
    if (!target || !registration) return;
    setLoadingRegistration(true);
    try {
      const found = await api.findRegistration(props.eventId, registration);
      // The dialog may be closed or another registration entered meanwhile.
      if (props.newRun !== target || registrationText() !== registration) return;
      setEdit(prev => ({
        ...prev,
        text: {
          ...prev.text,
          registration,
          firstname: found.firstname ?? "",
          lastname: found.lastname ?? "",
          siid: found.siid ? found.siid.toString() : "",
        },
      }));
    } catch (error) {
      showToast({ title: "Load registration error", description: errorMessage(error), variant: "destructive" });
    } finally {
      setLoadingRegistration(false);
    }
  };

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
      // Like in QuickEvent, the competitor has a run in every stage, the SI and its rent are common to all of them.
      const common = { siid: change.run.siid, cardlent: change.run.cardlent ?? false };
      for (let stageId = 1; stageId <= target.stageCount; stageId++) {
        if (stageId === target.stageId) continue;
        const runId = createdRunIds.get(stageId);
        if (runId === undefined) {
          createdRunIds.set(stageId, await api.insertRun(props.eventId, createdCompetitorId, stageId, common));
        } else {
          await api.updateRun(props.eventId, runId, common);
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
    setSaving(true);
    try {
      // Two separate calls, when the second one fails, the dialog stays open and the save can be repeated.
      if (!isRecordEmpty(change.competitor)) await api.updateCompetitor(props.eventId, row.competitor_id, change.competitor);
      if (!isRecordEmpty(change.run)) await api.updateRun(props.eventId, row.id, change.run);
      showToast({ title: "Run updated" });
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

  const fieldText = (field: RunTextField) => {
    const edited = edit().text[field];
    if (edited !== undefined) return edited;
    // The edited row, so the computed run time is shown.
    const row = result()?.row;
    return row ? runFieldText(row, field, props.stageStart) : "";
  };

  const Field = (p: { field: RunTextField; label: string; placeholder?: string; disabled?: boolean }) => {
    return (
      <TextField
        value={fieldText(p.field)}
        onChange={(value: string) => setText(p.field, value)}
        disabled={disabled() || p.disabled}
        validationState={result()?.errors[p.field] ? "invalid" : "valid"}
      >
        <TextFieldLabel>{p.label}</TextFieldLabel>
        <TextFieldInput placeholder={p.placeholder} autocomplete="off" />
        <TextFieldErrorMessage>{result()?.errors[p.field]}</TextFieldErrorMessage>
      </TextField>
    );
  };

  const FlagCheckbox = (p: { flag: RunEditFlag }) => (
    <label class="flex items-center gap-2">
      <input
        type="checkbox"
        checked={result()?.row[p.flag] ?? false}
        onChange={(e) => setFlag(p.flag, e.currentTarget.checked)}
      />
      {FLAG_LABELS[p.flag]}
    </label>
  );

  /** Texts of the offered start times, the run's own original and edited ones are always there, even if off-grid. */
  const startOptions = createMemo(() => {
    const times = [...props.startSlots ?? [], shownRow()?.starttimems, result()?.row.starttimems]
      .filter(time => time !== undefined)
      .sort(compareOptional);
    return [...new Set(times.map(time => formatStartTime(time, props.stageStart)))].filter(text => text);
  });

  const StartSelect = () => {
    const id = createUniqueId();
    return (
      <div class="flex flex-col gap-1">
        <label for={id} class="text-sm font-medium leading-none">Start</label>
        <select
          id={id}
          class="h-10 w-full rounded-md border border-border bg-input px-3 py-2 text-sm disabled:cursor-not-allowed disabled:opacity-50"
          onChange={(e) => setText("starttimems", e.currentTarget.value)}
          disabled={disabled() || !props.stageStart}
        >
          <option value="" selected={fieldText("starttimems") === ""}>—</option>
          <For each={startOptions()}>
            {(text) => <option value={text} selected={fieldText("starttimems") === text}>{text}</option>}
          </For>
        </select>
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
                <div class="flex items-end gap-2">
                  <div class="flex-1"><Field field="registration" label="Registration" /></div>
                  <Button
                    variant="secondary"
                    onClick={loadRegistration}
                    disabled={disabled() || loadingRegistration() || !registrationText()}
                  >
                    {loadingRegistration() ? "Loading..." : "Load"}
                  </Button>
                </div>
              </Show>

              <div class="grid grid-cols-2 gap-3">
                <Field field="lastname" label="Last name" />
                <Field field="firstname" label="First name" />
                <Show when={!isNew()}>
                  <Field field="registration" label="Registration" />
                </Show>
                <Field field="siid" label="SI" />
                <Show
                  when={props.startSlots}
                  fallback={<Field field="starttimems" label="Start" placeholder="hh:mm:ss" disabled={!props.stageStart} />}
                >
                  <StartSelect />
                </Show>
                <Field field="finishtimems" label="Finish" placeholder="hh:mm:ss" disabled={!props.stageStart} />
                <Field field="timems" label="Time" placeholder="m:ss" />
              </div>

              <fieldset class="grid grid-cols-2 gap-2 text-sm" disabled={disabled()}>
                <legend class="mb-2 font-medium">Flags</legend>
                <For each={RUN_EDIT_FLAGS}>
                  {(flag) => <FlagCheckbox flag={flag} />}
                </For>
              </fieldset>

              <fieldset class="grid grid-cols-2 gap-2 text-sm" disabled={disabled()}>
                <legend class="mb-2 font-medium">Card flags</legend>
                <For each={CARD_FLAGS}>
                  {(flag) => <FlagCheckbox flag={flag} />}
                </For>
                <label class="flex items-center gap-2 text-muted-foreground">
                  <input type="checkbox" checked={inRentTable()} disabled />
                  In rent table
                </label>
              </fieldset>

              <dl class="text-sm">
                <DetailItem label="Status">
                  <Show when={runStatus(result()?.row ?? row())} fallback="—">
                    {(status) => <ResultStatusBadge status={status()} />}
                  </Show>
                </DetailItem>
                <DetailItem label="Card">{cardRentStatus(result()?.row ?? row(), inRentTable())}</DetailItem>
                <DetailItem label="Class">{props.className || "—"}</DetailItem>
                <Show when={!isNew()}>
                  <DetailItem label="Run ID">{row().id}</DetailItem>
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
