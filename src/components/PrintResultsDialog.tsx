import { createSignal, For, Show } from "solid-js";
import { useQxEventApi } from "~/api/qxeventApi";
import { useWsClient } from "~/context/WsClient";
import { Button } from "~/components/ui/button";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "~/components/ui/dialog";
import { showToast } from "~/components/ui/toast";
import { createLiveRows, errorMessage } from "~/lib/reactive";
import { downloadFile, fileName, printHtml } from "~/lib/printHtml";
import { resultsPrintHtml } from "~/lib/resultsPrint";

/** Picks the classes of the stage and prints their results (or saves them to PDF from the print dialog), or saves them as an HTML page. */
export default function PrintResultsDialog(props: {
  open: boolean;
  onClose: () => void;
  eventId: number;
  stage: number | undefined;
  stageCount: number;
  eventName: string | undefined;
  eventDate: Date | undefined;
}) {
  const api = useQxEventApi();
  const { status } = useWsClient();

  const [selected, setSelected] = createSignal<Set<number>>(new Set());
  const [classPerPage, setClassPerPage] = createSignal(false);
  const [busy, setBusy] = createSignal(false);

  const classes = createLiveRows({
    args: () => {
      if (!props.open || status() !== "Connected" || props.stage === undefined) return undefined;
      return { eventId: props.eventId, stage: props.stage };
    },
    load: ({ eventId, stage }) => api.listClasses(eventId, stage),
    onLoaded: rows => setSelected(new Set(rows.map(c => c.id))),
  });

  const toggle = (id: number, checked: boolean) => {
    const next = new Set(selected());
    if (checked) next.add(id);
    else next.delete(id);
    setSelected(next);
  };

  const canGenerate = () => !busy() && selected().size > 0 && status() === "Connected";

  /** Builds the results document of the picked classes and prints it, or saves it as an HTML file. */
  const generate = async (output: "print" | "html") => {
    const stage = props.stage;
    if (stage === undefined) return;
    const picked = classes.rows().filter(c => selected().has(c.id));
    setBusy(true);
    try {
      const results = await api.listStageResults(props.eventId, picked.map(c => c.id), stage);
      const title = props.eventName || "Results";
      const subtitle = [
        "Results",
        props.stageCount > 1 ? `Stage ${stage}` : undefined,
        props.eventDate?.toLocaleDateString(),
      ].filter(part => part).join(" – ");
      const html = resultsPrintHtml({
        title,
        subtitle,
        footer: `Generated ${new Date().toLocaleString()}`,
        classPerPage: classPerPage(),
        classes: picked.map(c => ({ name: c.name, rows: results.get(c.id) ?? [] })),
      });
      const fileTitle = props.stageCount > 1 ? `${title} - E${stage} results` : `${title} - results`;
      props.onClose();
      if (output === "print") await printHtml(html, fileTitle);
      else downloadFile(html, `${fileName(fileTitle)}.html`, "text/html");
    } catch (error) {
      showToast({ title: "Results error", description: errorMessage(error), variant: "destructive" });
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open={props.open} onOpenChange={open => { if (!open) props.onClose(); }}>
      <DialogContent class="max-w-md">
        <DialogHeader>
          <DialogTitle>Print results{props.stageCount > 1 ? ` – stage ${props.stage}` : ""}</DialogTitle>
        </DialogHeader>

        <Show when={classes.error()}>
          <div class="text-red-600 p-2 border border-red-300 rounded bg-red-50">Load classes error: {classes.error()}</div>
        </Show>

        <div class="flex gap-2">
          <Button variant="outline" size="sm" onClick={() => setSelected(new Set(classes.rows().map(c => c.id)))}>All</Button>
          <Button variant="outline" size="sm" onClick={() => setSelected(new Set<number>())}>None</Button>
        </div>

        <div class="grid max-h-[50vh] grid-cols-3 gap-x-4 gap-y-1 overflow-y-auto">
          <Show when={!classes.loading()} fallback={<div class="col-span-3">Loading...</div>}>
            <For each={classes.rows()}>
              {cls => (
                <label class="flex items-center gap-2">
                  <input type="checkbox" checked={selected().has(cls.id)} onChange={e => toggle(cls.id, e.currentTarget.checked)} />
                  {cls.name}
                </label>
              )}
            </For>
          </Show>
        </div>

        <label class="flex items-center gap-2">
          <input type="checkbox" checked={classPerPage()} onChange={e => setClassPerPage(e.currentTarget.checked)} />
          One class per page
        </label>

        <DialogFooter>
          <Button variant="outline" onClick={props.onClose}>Cancel</Button>
          <Button variant="outline" onClick={() => generate("html")} disabled={!canGenerate()}>Save HTML</Button>
          <Button onClick={() => generate("print")} disabled={!canGenerate()}>
            {busy() ? "Loading..." : "Print"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
