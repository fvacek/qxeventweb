import { createEffect, createMemo, createSignal, For, on, Show, type JSX } from "solid-js";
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
import { fullName } from "~/lib/runnerEntry";
import { RUN_FLAGS, runStatus, type RunFlag } from "~/lib/results";
import { applyRunEdit, runFieldText, type RunEdit, type RunTextField } from "~/lib/runEdit";
import type { RunRow } from "~/lib/runs";
import { isRecordEmpty } from "~/lib/utils";

const FLAG_LABELS: Record<RunFlag, string> = {
  disqualifiedbyorganizer: "Disqualified by organizer",
  mispunch: "Mispunch",
  badcheck: "Bad check",
  notstart: "Did not start",
  notfinish: "Did not finish",
  overtime: "Over time",
  notcompeting: "Not competing",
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

/** Detail of a run, open while `row` is set. Fields not edited follow the live changes of the row. */
export default function RunDetailDialog(props: {
  eventId: number;
  row: RunRow | undefined;
  className: string | undefined;
  stageStart: Date | undefined;
  canEdit: boolean;
  onClose: () => void;
}) {
  const api = useQxEventApi();
  const [edit, setEdit] = createSignal<RunEdit>(NO_EDIT);
  const [saving, setSaving] = createSignal(false);

  // The last row stays shown while the dialog is closing.
  const shownRow = createMemo<RunRow | undefined>(prev => props.row ?? prev);
  createEffect(on(() => props.row?.id, id => { if (id !== undefined) setEdit(NO_EDIT); }));

  const result = createMemo(() => {
    const row = shownRow();
    return row && applyRunEdit(row, edit(), props.stageStart);
  });
  const hasErrors = () => Object.keys(result()?.errors ?? {}).length > 0;
  const isChanged = () => {
    const change = result()?.change;
    return change !== undefined && !(isRecordEmpty(change.run) && isRecordEmpty(change.competitor));
  };
  const disabled = () => !props.canEdit || saving();
  const canSave = () => !disabled() && isChanged() && !hasErrors();

  const setText = (field: RunTextField, value: string) => setEdit(prev => {
    const text = { ...prev.text, [field]: value };
    // The run time is computed again from the new start and finish.
    if (field === "starttimems" || field === "finishtimems") delete text.timems;
    return { ...prev, text };
  });
  const setFlag = (flag: RunFlag, value: boolean) =>
    setEdit(prev => ({ ...prev, flags: { ...prev.flags, [flag]: value } }));

  const save = async (e: SubmitEvent) => {
    e.preventDefault();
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

  const Field = (p: { field: RunTextField; label: string; placeholder?: string; disabled?: boolean }) => {
    const text = () => {
      const edited = edit().text[p.field];
      if (edited !== undefined) return edited;
      // The edited row, so the computed run time is shown.
      const row = result()?.row;
      return row ? runFieldText(row, p.field, props.stageStart) : "";
    };
    return (
      <TextField
        value={text()}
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

  return (
    <Dialog open={props.row !== undefined} onOpenChange={(open) => { if (!open) props.onClose(); }}>
      <DialogContent class="max-w-md">
        <Show when={shownRow()}>
          {(row) => (
            <form class="space-y-4" onSubmit={save}>
              <DialogHeader>
                <DialogTitle>{fullName(row().lastname, row().firstname) || "Run detail"}</DialogTitle>
              </DialogHeader>

              <Show when={!props.canEdit}>
                <p class="text-sm text-muted-foreground">
                  Read-only, runs can be edited here only when the event database mode is Master or Replica.
                </p>
              </Show>

              <div class="grid grid-cols-2 gap-3">
                <Field field="lastname" label="Last name" />
                <Field field="firstname" label="First name" />
                <Field field="registration" label="Registration" />
                <Field field="siid" label="SI" />
                <Field field="starttimems" label="Start" placeholder="hh:mm:ss" disabled={!props.stageStart} />
                <Field field="finishtimems" label="Finish" placeholder="hh:mm:ss" disabled={!props.stageStart} />
                <Field field="timems" label="Time" placeholder="m:ss" />
              </div>

              <fieldset class="grid grid-cols-2 gap-2 text-sm" disabled={disabled()}>
                <legend class="mb-2 font-medium">Flags</legend>
                <For each={RUN_FLAGS}>
                  {(flag) => (
                    <label class="flex items-center gap-2">
                      <input
                        type="checkbox"
                        checked={result()?.row[flag] ?? false}
                        onChange={(e) => setFlag(flag, e.currentTarget.checked)}
                      />
                      {FLAG_LABELS[flag]}
                    </label>
                  )}
                </For>
              </fieldset>

              <dl class="text-sm">
                <DetailItem label="Status">
                  <Show when={runStatus(result()?.row ?? row())} fallback="—">
                    {(status) => <ResultStatusBadge status={status()} />}
                  </Show>
                </DetailItem>
                <DetailItem label="Class">{props.className || "—"}</DetailItem>
                <DetailItem label="Run ID">{row().id}</DetailItem>
                <DetailItem label="Competitor ID">{row().competitor_id}</DetailItem>
              </dl>

              <DialogFooter>
                <Button variant="outline" onClick={props.onClose}>{props.canEdit ? "Cancel" : "Close"}</Button>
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
