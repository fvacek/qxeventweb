import { useQxEventApi } from "~/api/qxeventApi";
import { showToast } from "~/components/ui/toast";
import { useSubscribe } from "~/context/SubscribeContext";
import { useWsClient } from "~/context/WsClient";
import { createLiveRows, errorMessage } from "~/lib/reactive";
import { applyRecChngToEvents } from "~/lib/events";

/** Events registered in qxeventd, loaded on connect and kept current from recchng. Has to be called in a component. */
export function createEventList() {
  const api = useQxEventApi();
  const { status } = useWsClient();
  const { onRecchng } = useSubscribe();

  const events = createLiveRows({
    args: () => status() === "Connected" ? {} : undefined,
    load: () => api.listEvents(),
    onError: error => showToast({ title: "Reload table error", description: errorMessage(error), variant: "destructive" }),
  });

  onRecchng(recchng => events.setRows(rows => applyRecChngToEvents(rows, recchng)));

  return events;
}
