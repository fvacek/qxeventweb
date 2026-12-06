import { createEffect, createSignal, untrack } from "solid-js";
import { createStore, reconcile } from "solid-js/store";
import { ShvRI } from "libshv-js";
import { parse } from "valibot";

import { parseEventRecord, useQxEventApi } from "~/api/qxeventApi";
import { showToast } from "~/components/ui/toast";
import { useAppConfig } from "~/context/AppConfig";
import { useWsClient } from "~/context/WsClient";
import { createEmitter } from "~/lib/emitter";
import { EventConfig } from "~/lib/eventConfig";
import { createDebounced, errorMessage } from "~/lib/reactive";
import { subscribeSignal } from "~/lib/rpc";
import type { EventRecord } from "~/schema/event-record-schema";
import { RecChngSchema, type RecChng } from "~/schema/rpc-sql-schema";

const RELOAD_DEBOUNCE_MS = 300;

/**
 * State of the event opened in the page: its config table, qxeventd event record and working stage,
 * kept current from the event's signals. Has to be called in a component.
 */
export function createOpenedEvent(eventId: () => number) {
  const api = useQxEventApi();
  const appConfig = useAppConfig();
  const { wsClient, status } = useWsClient();

  const [workingStage, setWorkingStage] = createSignal<number | undefined>(undefined);
  const [eventConfig, setEventConfig] = createStore(new EventConfig());
  // qxeventd's event record (owner, members, ...), kept apart from the config table data.
  const [eventRecord, setEventRecord] = createSignal<EventRecord | undefined>(undefined);
  const [loading, setLoading] = createSignal(false);
  const [error, setError] = createSignal("");
  // recchng of the event DB, delivered to the tabs.
  const eventRecchng = createEmitter<RecChng>();

  const applyEventConfig = (config: EventConfig) => {
    setEventConfig(config);
    // Keep the user's choice unless it no longer exists (e.g. stage count was lowered).
    setWorkingStage(prev => prev === undefined || prev > config.stageCount ? config.currentStage : prev);
  };

  // Each reload bumps its sequence number; a response that is no longer the latest one is dropped,
  // so overlapping reloads (recchng vs. reconnect) can't leave stale data behind.
  let eventRecordSeq = 0;
  const reloadEventRecord = async () => {
    const seq = ++eventRecordSeq;
    const record = await api.eventRecord(eventId());
    if (seq === eventRecordSeq) setEventRecord(record);
  };

  // Re-reads the config table; does not touch `loading`, so it can run on recchng without remounting the tabs.
  let configSeq = 0;
  const reloadConfigTable = async () => {
    const seq = ++configSeq;
    const config = await api.readEventConfig(eventId());
    if (seq === configSeq) applyEventConfig(config);
  };

  // Number of our own pending openEvent calls, their `isOpenChng true` signal must not trigger another reset.
  // A counter, not a flag, so an overlapping load finishing first doesn't clear it for the other one.
  let pendingOpens = 0;

  // Each load bumps it; a load that is no longer the latest one (navigated to another event,
  // reset or reconnect meanwhile) stops and leaves the state to the newer load.
  let loadSeq = 0;

  /** `reset` drops all event state and remounts the tabs, as if the event was opened for the first time. */
  const loadEvent = async (reset = false) => {
    const seq = ++loadSeq;
    const id = eventId();
    // The route can also change to an id that starts no new load (e.g. an invalid one).
    const isCurrent = () => seq === loadSeq && eventId() === id;
    // Drop the responses of reloads started before this load, they may belong to the previous event.
    ++eventRecordSeq;
    ++configSeq;
    // Only the first load of an event shows the loading state; reloads after a reconnect
    // update the config in place, so the tabs (and their selections) stay mounted.
    const initial = reset || untrack(eventRecord)?.id !== id;

    if (initial) {
      setEventRecord(undefined);
      setEventConfig(reconcile(new EventConfig()));
      setWorkingStage(undefined);
      setLoading(true);
    }
    setError("");

    try {
      pendingOpens++;
      const mountPoint = await api.openEvent(id).finally(() => { pendingOpens--; });
      if (!isCurrent()) return;
      if (appConfig.debug) console.log(`Event ${id} opened at ${mountPoint}`);
      await Promise.all([reloadEventRecord(), reloadConfigTable()]);
    } catch (e) {
      console.error("Failed to load event:", e);
      // A superseded load (e.g. for an event we already navigated away from) must not affect the current one.
      if (!isCurrent()) return;
      setError(`Failed to load event config: ${errorMessage(e)}`);
    } finally {
      if (isCurrent()) setLoading(false);
    }
  };

  const debouncedReload = (load: () => Promise<void>, what: string) => createDebounced(() => {
    load().catch(e => {
      console.error(`Failed to reload ${what}:`, e);
      showToast({ title: `Failed to reload ${what}`, description: errorMessage(e), variant: "destructive" });
    });
  }, RELOAD_DEBOUNCE_MS);
  // Config is saved in batches (one recchng per key), so the reload is debounced.
  const scheduleConfigReload = debouncedReload(reloadConfigTable, "event config");
  // A DB replacement emits `isOpenChng` false and true right after each other, they are handled as one reset.
  // The reset reopens a closed event, the page shows it, so it has to be open.
  const scheduleEventReset = debouncedReload(() => loadEvent(true), "event");

  // Load the event when connected and when the event id changes.
  createEffect(() => {
    if (status() !== "Connected" || !(eventId() > 0)) return;
    untrack(() => void loadEvent());

    const id = eventId();
    const client = wsClient()!;
    subscribeSignal(client, ShvRI.fromPathMethodSignal(appConfig.eventSqlApiPath(id), "", "recchng"), (_path, _signal, param) => {
      try {
        eventRecchng.emit(parse(RecChngSchema, param));
      } catch (e) {
        console.error("Error parsing event recchng:", e, param);
      }
    });

    // Owner and members come from the event record, so organizer rights follow changes made while the event is open.
    subscribeSignal(client, ShvRI.fromPathMethodSignal(appConfig.eventCtlApiPath(), "eventRecord", "eventRecordChng"), (_path, _signal, param) => {
      try {
        const record = parseEventRecord(param);
        if (record.id !== id) return;
        // The signal carries the current record, a reload still in flight would overwrite it with an older one.
        ++eventRecordSeq;
        setEventRecord(record);
      } catch (e) {
        console.error("Error parsing eventRecordChng:", e, param);
      }
    });

    // qxeventd closes the event when its DB is replaced (and reopens it), on expiry or on request;
    // the data shown may be stale then, so the whole event state is reset and reloaded.
    subscribeSignal(client, ShvRI.fromPathMethodSignal(appConfig.eventApiPath(id), "", "isOpenChng"), (_path, _signal, param) => {
      if (param === true && pendingOpens > 0) return;
      console.log(`Event ${id} ${param === true ? "opened" : "closed"}, resetting event state`);
      scheduleEventReset();
    });
  });

  // Config table rows are keyed by a text `id` (config key), not a numeric one, so the recchng payload can't be applied
  // directly; re-read the config instead (e.g. QuickEvent changing event.currentStageId).
  eventRecchng.listen(recchng => {
    if (recchng.table.toLowerCase() === "config") scheduleConfigReload();
  });

  return {
    eventConfig,
    eventRecord,
    workingStage,
    setWorkingStage,
    loading,
    error,
    /** Calls the handler for each recchng of the event DB while the calling component lives. */
    onRecchng: eventRecchng.listen,
  };
}

export type OpenedEvent = ReturnType<typeof createOpenedEvent>;
