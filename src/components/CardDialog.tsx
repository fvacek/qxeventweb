import { createEffect, createSignal, For, on, Show } from "solid-js";
import { Button } from "~/components/ui/button";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "~/components/ui/dialog";
import { useQxEventApi } from "~/api/qxeventApi";
import { cardReadout, type ReadCard } from "~/lib/card";
import { errorMessage } from "~/lib/reactive";

/** The run to show the card of. */
export type CardTarget = {
  runId: number;
  /** Shown in the title, e.g. the competitor's name. */
  title: string;
  className: string | undefined;
  /** Start in seconds since midnight, used when the card has no start punch. */
  runStart: number | undefined;
};

/** Readout of the run's SI card, open while `target` is set; the card is loaded on opening. */
export default function CardDialog(props: { eventId: number; target: CardTarget | undefined; onClose: () => void }) {
  const api = useQxEventApi();
  const [card, setCard] = createSignal<ReadCard | undefined>(undefined);
  const [loading, setLoading] = createSignal(false);
  const [error, setError] = createSignal<string | undefined>(undefined);
  let request = 0;

  // The last target stays shown while the dialog is closing.
  const [shown, setShown] = createSignal<CardTarget | undefined>(undefined);

  createEffect(on(() => props.target?.runId, runId => {
    const target = props.target;
    if (runId === undefined || !target) return;
    setShown(target);
    const req = ++request;
    setCard(undefined);
    setError(undefined);
    setLoading(true);
    api.getRunCard(props.eventId, runId)
      .then(result => { if (req === request) setCard(result); })
      .catch(e => { if (req === request) setError(errorMessage(e)); })
      .finally(() => { if (req === request) setLoading(false); });
  }));

  return (
    <Dialog open={props.target !== undefined} onOpenChange={(open) => { if (!open) props.onClose(); }}>
      <DialogContent class="max-w-md">
        <DialogHeader>
          <DialogTitle>Card{shown()?.title ? ` – ${shown()?.title}` : ""}</DialogTitle>
        </DialogHeader>
        <Show
          when={card()}
          fallback={
            <p class="text-sm text-muted-foreground">
              {loading() ? "Loading..." : error() ? `Load card error: ${error()}` : "No card read out for this run."}
            </p>
          }
        >
          {(card) => {
            const readout = () => cardReadout(card(), shown()?.runStart);
            return (
              <div class="space-y-2">
                <dl class="flex flex-wrap gap-x-6 gap-y-1 text-sm tabular-nums">
                  <Show when={shown()?.className}>
                    {(className) => <div class="flex gap-2"><dt class="text-muted-foreground">Class</dt><dd>{className()}</dd></div>}
                  </Show>
                  <div class="flex gap-2"><dt class="text-muted-foreground">SI</dt><dd>{card().siid}</dd></div>
                  <div class="flex gap-2"><dt class="text-muted-foreground">Check</dt><dd>{readout().check ?? "—"}</dd></div>
                  <div class="flex gap-2"><dt class="text-muted-foreground">Start</dt><dd>{readout().start ?? "—"}</dd></div>
                </dl>
                <div class="max-h-[60vh] overflow-y-auto pr-3 [scrollbar-gutter:stable]">
                  <table class="w-full text-sm tabular-nums">
                    <thead class="text-muted-foreground">
                      <tr>
                        <th class="text-left font-medium">#</th>
                        <th class="text-right font-medium">Code</th>
                        <th class="text-right font-medium">Time</th>
                        <th class="text-right font-medium">Elapsed</th>
                        <th class="text-right font-medium">Split</th>
                      </tr>
                    </thead>
                    <tbody>
                      <For each={readout().lines}>
                        {(line) => (
                          <tr class={line.finish ? "font-bold" : undefined}>
                            <td>{line.label}</td>
                            <td class="text-right">{line.code ?? ""}</td>
                            <td class="text-right">{line.time ?? "—"}</td>
                            <td class="text-right">{line.elapsed ?? ""}</td>
                            <td class="text-right">{line.split ?? ""}</td>
                          </tr>
                        )}
                      </For>
                    </tbody>
                  </table>
                </div>
              </div>
            );
          }}
        </Show>
        <DialogFooter>
          <Button type="button" variant="outline" onClick={props.onClose}>Close</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
