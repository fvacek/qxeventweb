import { For, createSignal, createEffect, onCleanup, untrack } from "solid-js";
import { createStore, reconcile } from "solid-js/store";
import { RpcValue, ShvRI, CallRpcMethodOptions } from "libshv-js";
import { useAppConfig } from "~/context/AppConfig";
import { useWsClient } from "~/context/WsClient";
import { EventConfig, eventName, parseEventConfig } from "~/lib/eventConfig";
import { showToast } from "~/components/ui/toast";
import { RecChng, RecChngSchema, SqlOperation } from "~/schema/rpc-sql-schema";
import { parse } from "valibot";
import { EventIdParamSchema, EventRecord, EventRecordSchema, OpenEventResultSchema } from "~/schema/event-record-schema";
import { makeMapRecursive, rpcMapToObject } from "~/lib/utils";
import { subscribeSignal } from "~/lib/rpc";
import { Tabs, TabsList, TabsTrigger, TabsContent } from "~/components/ui/tabs";
import { StageControl } from "~/components/StageControl";
import EventInfoTab from "~/components/EventInfoTab";
import StartTab from "../components/StartTab";
import LateEntriesTab from "~/components/LateEntriesTab";
import { useAuth } from "~/context/AuthContext";
import { useSubscribe } from "~/context/SubscribeContext";
import ResultsTab from "~/components/ResultsTab";

export { EventConfig, isEventOrganizer } from "~/lib/eventConfig";
export type { StageConfig } from "~/lib/eventConfig";

const CONFIG_RELOAD_DEBOUNCE_MS = 300;

interface EventProps {
  event_id_str: string;
}



const OpenedEvent = (props: EventProps) => {
  const appConfig = useAppConfig();
  const { wsClient, status } = useWsClient();
  const { user } = useAuth();
  const { recchngReceived: eventsRecchng } = useSubscribe();

  // Derived from the route param, so navigating to another event reloads instead of keeping the old one.
  const eventId = () => parseInt(props.event_id_str);
  const [workingStage, setWorkingStage] = createSignal<number | undefined>(undefined);
  const [eventConfig, setEventConfig] = createStore(new EventConfig());
  // qxeventd's event record (owner, members, ...), kept apart from the config table data.
  const [eventRecord, setEventRecord] = createSignal<EventRecord | undefined>(undefined);
  const [loading, setLoading] = createSignal(false);
  const [error, setError] = createSignal<string>("");
  const [recchngReceived, setRecchngReceived] = createSignal<RecChng | null>(null);
  const [activeTab, setActiveTab] = createSignal("runs");

  const callRpcMethod = async (shvPath: string | undefined, method: string, params?: RpcValue, requestUserId?: boolean) => {
    const client = wsClient();
    if (!client) {
      throw new Error("WebSocket client not initialized");
    }
    const opts: CallRpcMethodOptions = { requestUserId };
    let result = await client.callRpcMethod(shvPath, method, params, opts);
    if (result instanceof Error) {
      console.error("RPC error:", result);
      throw new Error(result.message);
    }
    if (appConfig.debug) {
      console.log("Event config raw result:", result);
    }
    return result;
  };

  const applyEventConfig = (configTable: RpcValue) => {
    const eventConfig = parseEventConfig(configTable);
    setEventConfig(eventConfig);
    // Keep the user's choice unless it no longer exists (e.g. stage count was lowered).
    setWorkingStage(prev => prev === undefined || prev > eventConfig.stageCount ? eventConfig.currentStage : prev);
  };

  // Each reload bumps its sequence number; a response that is no longer the latest one is dropped,
  // so overlapping reloads (recchng vs. reconnect) can't leave stale data behind.
  let eventRecordSeq = 0;
  const reloadEventRecord = async () => {
    const seq = ++eventRecordSeq;
    const eventIdParam = makeMapRecursive(parse(EventIdParamSchema, { event_id: eventId() }));
    const eventData = await callRpcMethod(appConfig.eventCtlApiPath(), "eventData", eventIdParam);
    if (seq !== eventRecordSeq) return;
    setEventRecord(parse(EventRecordSchema, rpcMapToObject(eventData)));
  };

  // Re-reads the config table; does not touch `loading`, so it can run on recchng without remounting the tabs.
  let configSeq = 0;
  const reloadConfigTable = async () => {
    const seq = ++configSeq;
    const result = await callRpcMethod(appConfig.eventSqlApiPath(eventId()), "query", [
      "SELECT * FROM config",
    ]);
    if (seq !== configSeq) return;
    applyEventConfig(result);
  };

  // Number of our own pending openEvent calls, their `isOpenChng true` signal must not trigger another reset.
  // A counter, not a flag, so an overlapping load finishing first doesn't clear it for the other one.
  let pendingOpens = 0;

  // Each load bumps it; a load that is no longer the latest one (navigated to another event,
  // reset or reconnect meanwhile) stops and leaves the state to the newer load.
  let loadSeq = 0;

  /** `reset` drops all event state and remounts the tabs, as if the event was opened for the first time. */
  const loadEventConfig = async (reset = false) => {
    const seq = ++loadSeq;
    const event_id = eventId();
    // The route can also change to an id that starts no new load (e.g. an invalid one).
    const isCurrent = () => seq === loadSeq && eventId() === event_id;
    // Drop the responses of reloads started before this load, they may belong to the previous event.
    ++eventRecordSeq;
    ++configSeq;
    // Only the first load of an event shows the loading state; reloads after a reconnect
    // update the config in place, so the tabs (and their selections) stay mounted.
    const initial = reset || untrack(eventRecord)?.id !== event_id;

    if (appConfig.debug) {
      console.log("Loading event config for event ID:", event_id);
    }

    if (initial) {
      setEventRecord(undefined);
      setEventConfig(reconcile(new EventConfig()));
      setWorkingStage(undefined);
      setRecchngReceived(null);
      setLoading(true);
    }
    setError("");

    try {
      // open event
      const eventIdParam = makeMapRecursive(parse(EventIdParamSchema, { event_id }));
      pendingOpens++;
      const open_event_result = await callRpcMethod(`${appConfig.eventCtlApiPath()}`, "openEvent", eventIdParam)
        .finally(() => { pendingOpens--; });
      if (!isCurrent()) return;
      const { mount_point } = parse(OpenEventResultSchema, rpcMapToObject(open_event_result));
      console.log("Loading event_mount_point:", mount_point);

      await Promise.all([reloadEventRecord(), reloadConfigTable()]);
    } catch (error) {
      console.error("Failed to load event config:", error);
      // A superseded load (e.g. for an event we already navigated away from) must not affect the current one.
      if (!isCurrent()) return;
      setError(`Failed to load event config: ${error instanceof Error ? error.message : 'Unknown error'}`);
    } finally {
      if (isCurrent()) setLoading(false);
    }
  };

  // Load event config when WebSocket is connected and event ID changes
  createEffect(() => {
    if (status() === "Connected" && eventId() > 0) {
      // Untracked so the signals read inside the load (before its first await) don't become dependencies.
      untrack(() => void loadEventConfig());

      const eid = eventId();
      const client = wsClient()!;
      // Subscribe to event SQL path (used by LateEntries)
      console.log("Subscribing SQL recchng", appConfig.eventSqlApiPath(eid));
      subscribeSignal(client, ShvRI.fromPathMethodSignal(appConfig.eventSqlApiPath(eid), "", "recchng"), (_path, _signal, param) => {
        try {
          setRecchngReceived(parse(RecChngSchema, param));
        } catch (error) {
          console.error("Error parsing event recchng:", error, param);
        }
      });

      // qxeventd closes the event when its DB is replaced (and reopens it), on expiry or on request;
      // the data shown may be stale then, so the whole event state is reset and reloaded.
      subscribeSignal(client, ShvRI.fromPathMethodSignal(appConfig.eventApiPath(eid), "", "isOpenChng"), (_path, _signal, param) => {
        if (param === true && pendingOpens > 0) return;
        console.log(`Event ${eid} ${param === true ? "opened" : "closed"}, resetting event state`);
        scheduleEventReset();
      });
    }
  });

  // Config table rows are keyed by a text `id` (config key), not a numeric one, so the recchng payload can't be applied
  // directly; re-read the config instead (e.g. QuickEvent changing event.currentStageId).
  // Config is saved in batches (one recchng per key), so the reload is debounced.
  const debounced = (fn: () => Promise<void>, what: string) => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    onCleanup(() => clearTimeout(timer));
    return () => {
      clearTimeout(timer);
      timer = setTimeout(() => {
        fn().catch(error => {
          console.error(`Failed to reload ${what}:`, error);
          showToast({ title: `Failed to reload ${what}`, description: error instanceof Error ? error.message : String(error), variant: "destructive" });
        });
      }, CONFIG_RELOAD_DEBOUNCE_MS);
    };
  };
  const scheduleConfigReload = debounced(reloadConfigTable, "event config");
  const scheduleEventRecordReload = debounced(reloadEventRecord, "event record");
  // A DB replacement emits `isOpenChng` false and true right after each other, they are handled as one reset.
  // The reset reopens a closed event, the page shows it, so it has to be open.
  const scheduleEventReset = debounced(() => loadEventConfig(true), "event");

  createEffect(() => {
    const recchng = recchngReceived();
    if (recchng?.table.toLowerCase() !== "config") return;
    scheduleConfigReload();
  });

  // The events table lives in qxeventd's DB (SubscribeContext), not the event DB; owner and members
  // come from there, so organizer rights follow changes made while the event is open.
  createEffect(() => {
    const recchng = eventsRecchng();
    if (recchng?.table !== "events" || recchng.op !== SqlOperation.Update) return;
    if (recchng.id !== untrack(eventId)) return;
    scheduleEventRecordReload();
  });

  return (
    <div class="flex w-full flex-col items-center justify-center p-4">
      <div class="flex flex-row w-full mb-6 justify-between">
        <p class="text-3xl font-bold">{eventName(eventConfig, eventRecord())}</p>
        <div class="flex items-center gap-3">
          <StageControl currentStage={() => eventConfig.currentStage} />
          <label class="flex items-center gap-2 text-sm font-medium">
            Working stage
            <select
              value={workingStage()?.toString()}
              onChange={(e) => setWorkingStage(Number(e.currentTarget.value))}
              disabled={loading() || status() !== "Connected"}
              class="rounded-md border border-border bg-input px-3 py-2 text-sm"
            >
              <For each={Array.from({ length: eventConfig.stageCount }, (_, index) => index + 1)}>{stage => (
                <option value={stage.toString()}>{stage}</option>
              )}</For>
            </select>
          </label>
        </div>
      </div>


      {loading() && (
        <div class="text-blue-600 mb-4">Loading event configuration...</div>
      )}

      {error() && (
        <div class="text-red-600 mb-4 p-2 border border-red-300 rounded bg-red-50">
          {error()}
        </div>
      )}

      {!loading() && !error() && eventRecord() && (
        <div class="w-full max-w-7xl">
          <Tabs value={activeTab()} onChange={setActiveTab} class="w-full">
            <TabsList class="flex w-full flex-row">
              <TabsTrigger value="runs">Start</TabsTrigger>
              <TabsTrigger value="results">Results</TabsTrigger>
              <TabsTrigger value="event-info">Event info</TabsTrigger>
              <TabsTrigger value="late_entries" disabled={!user()}>Late entries</TabsTrigger>
            </TabsList>

            <TabsContent value="event-info" class="space-y-4">
              <EventInfoTab eventConfig={eventConfig} eventRecord={eventRecord} />
            </TabsContent>

            <TabsContent value="runs" class="space-y-4">
              <StartTab
                eventId={eventId()}
                eventConfig={() => eventConfig}
                eventRecord={eventRecord}
                currentStage={() => eventConfig.currentStage}
                workingStage={workingStage}
                recchngReceived={recchngReceived}
                onNewLateEntrySaved={() => setActiveTab("late_entries")}
              />
            </TabsContent>

            <TabsContent value="results" class="space-y-4">
              <ResultsTab eventId={eventId()} eventConfig={() => eventConfig} workingStage={workingStage} recchngReceived={recchngReceived} />
            </TabsContent>

            <TabsContent value="late_entries" class="space-y-4">
              <LateEntriesTab
                eventId={eventId()}
                eventConfig={() => eventConfig}
                eventRecord={eventRecord}
                currentStage={() => eventConfig.currentStage}
                workingStage={workingStage}
                recchngReceived={recchngReceived}
              />
            </TabsContent>
          </Tabs>
        </div>
      )}
    </div>
  );
};

export default OpenedEvent;
