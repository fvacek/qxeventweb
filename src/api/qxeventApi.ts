import type { RpcValue } from "libshv-js";
import { number, parse, string } from "valibot";

import { useAppConfig } from "~/context/AppConfig";
import { useWsClient } from "~/context/WsClient";
import { callRpcMethod } from "~/lib/rpc";
import { createSqlTable } from "~/lib/SqlTable";
import { makeMapRecursive, rpcMapToObject } from "~/lib/utils";
import { parseEventConfig, type EventConfig } from "~/lib/eventConfig";
import { parseClassDefs, type ClassDef } from "~/lib/classDef";
import { optionalNumber, parseClassResultRows, parseResultRows, rankResults, type ResultRow } from "~/lib/results";
import { deleteCompetitorRpcParams, insertCompetitorRpcParams, insertCompetitorRunsRpcParams, saveCompetitorRunsRpcParams, swapStartsRpcParams, updateRunRpcParams, type RunChange } from "~/lib/runEdit";
import { parseReadCard, type ReadCard } from "~/lib/card";
import { parseRunRows, parseStageRunRows, sortRuns, type RunRow } from "~/lib/runs";
import { lateEntryRpcParams, parseRunnerEntryRows, parseRunnerRows, type LateEntry, type RunnerEntryRow } from "~/lib/runnerEntry";
import {
  ApiTokenParamSchema,
  CreateEventParamSchema,
  CreateEventResultSchema,
  EventIdParamSchema,
  EventRecordSchema,
  EventRecordTableSchema,
  OpenEventResultSchema,
  UpdateEventRecordParamSchema,
  type EventRecord,
  type EventTableRecord,
} from "~/schema/event-record-schema";
import { CONFIG_QUERY, RENTED_CARDS_QUERY, classRunsQuery, classesQuery, competitorRunIdsQuery, competitorRunsQuery, lateEntriesQuery, registrationQuery, resultsQuery, runCardQuery, runsQuery, searchRegistrationsQuery, stageResultsQuery } from "./sql";

/** Parses the `eventRecord` result or the `eventRecordChng` signal param. */
export function parseEventRecord(value: unknown): EventRecord {
  return parse(EventRecordSchema, rpcMapToObject(value));
}

export type Registration = { registration?: string; firstname?: string; lastname?: string; siid?: number };

/**
 * Typed qxeventd API over the current broker connection: each method makes the RPC call
 * and validates / parses its result, so components deal with neither SHV paths nor wire formats.
 * Has to be called in a component (it reads the WS client and config contexts).
 */
export function useQxEventApi() {
  const { wsClient } = useWsClient();
  const config = useAppConfig();

  const call = (path: string, method: string, params?: RpcValue) => callRpcMethod(wsClient(), path, method, params);
  const callEventCtl = (method: string, params?: RpcValue) => call(config.eventCtlApiPath(), method, params);
  const query = (eventId: number, sql: string) => call(config.eventSqlApiPath(eventId), "query", [sql]);
  const eventIdParam = (eventId: number) => makeMapRecursive(parse(EventIdParamSchema, { event_id: eventId }));

  return {
    // qxeventd event registry

    listEvents: async (): Promise<EventTableRecord[]> =>
      parse(EventRecordTableSchema, await callEventCtl("listEvents")),

    /** @returns the new event's id */
    createEvent: async (owner: string): Promise<number> => {
      const result = await callEventCtl("createEvent", makeMapRecursive(parse(CreateEventParamSchema, { owner })));
      return parse(CreateEventResultSchema, rpcMapToObject(result)).event_id;
    },

    /** Event record, without the API token, see `apiToken`. Changes are signalled by `eventRecordChng`, see `parseEventRecord`. */
    eventRecord: async (eventId: number): Promise<EventRecord> =>
      parseEventRecord(await callEventCtl("eventRecord", eventIdParam(eventId))),

    /** API token of the event, for its owner, the token holder and Service users only. */
    apiToken: async (eventId: number): Promise<string> =>
      parse(string(), await callEventCtl("apiToken", eventIdParam(eventId))),

    updateEventRecord: async (eventId: number, change: Record<string, RpcValue>): Promise<void> => {
      const params = parse(UpdateEventRecordParamSchema, { event_id: eventId, change });
      await callEventCtl("updateEventRecord", makeMapRecursive({ event_id: params.event_id, change: makeMapRecursive(params.change) }));
    },

    deleteEvent: async (apiToken: string): Promise<void> => {
      const result = await callEventCtl("deleteEvent", makeMapRecursive(parse(ApiTokenParamSchema, { api_token: apiToken })));
      if (!result) throw new Error("Failed to delete event");
    },

    /** Opens the event DB in qxeventd, @returns its mount point */
    openEvent: async (eventId: number): Promise<string> =>
      parse(OpenEventResultSchema, rpcMapToObject(await callEventCtl("openEvent", eventIdParam(eventId)))).mount_point,

    // Event DB

    readEventConfig: async (eventId: number): Promise<EventConfig> =>
      parseEventConfig(await query(eventId, CONFIG_QUERY)),

    listClasses: async (eventId: number, stage: number): Promise<ClassDef[]> =>
      parseClassDefs(await query(eventId, classesQuery(stage))),

    listRuns: async (eventId: number, classId: number, stage: number): Promise<RunnerEntryRow[]> =>
      parseRunnerRows(await query(eventId, runsQuery(classId, stage))),

    /** Ranked results, see `rankResults`. */
    listResults: async (eventId: number, classId: number, stage: number): Promise<ResultRow[]> =>
      rankResults(parseResultRows(await query(eventId, resultsQuery(classId, stage)))),

    /** Ranked results of the classes by class ID, a class without runners is missing. */
    listStageResults: async (eventId: number, classIds: number[], stage: number): Promise<Map<number, ResultRow[]>> =>
      classIds.length === 0 ? new Map() : parseClassResultRows(await query(eventId, stageResultsQuery(classIds, stage))),

    /** Runs of the Runs tab sorted by start time. */
    listClassRuns: async (eventId: number, classId: number, stage: number): Promise<RunRow[]> =>
      sortRuns(parseRunRows(await query(eventId, classRunsQuery(classId, stage)))),

    /** Saves the changed run columns, at least one is required. For organizers only, in Master and Replica DB mode. */
    updateRun: async (eventId: number, runId: number, run: RunChange["run"]): Promise<void> => {
      await call(config.eventApiPath(eventId), "updateRun", updateRunRpcParams(runId, run));
    },

    /** Swaps the start times of two runs, see `swapStartsRpcParams`. Same rights as for `updateRun`. */
    swapStarts: async (eventId: number, a: RunRow, b: RunRow): Promise<void> => {
      await call(config.eventApiPath(eventId), "transactionBatch", swapStartsRpcParams(a, b));
    },

    /** Saves the competitor and their runs in a single transaction, see `saveCompetitorRunsRpcParams`. */
    saveCompetitorRuns: async (eventId: number, ...args: Parameters<typeof saveCompetitorRunsRpcParams>): Promise<void> => {
      await call(config.eventApiPath(eventId), "transactionBatch", saveCompetitorRunsRpcParams(...args));
    },

    /** Adds a competitor to the class, @returns its ID. Their runs have to be inserted separately. */
    insertCompetitor: async (eventId: number, classId: number, competitor: RunChange["competitor"]): Promise<number> =>
      parse(number(), await call(config.eventApiPath(eventId), "updateCompetitor", insertCompetitorRpcParams(classId, competitor))),

    /** Adds the runs of a just inserted competitor in a single transaction, see `insertCompetitorRunsRpcParams`. */
    insertCompetitorRuns: async (eventId: number, ...args: Parameters<typeof insertCompetitorRunsRpcParams>): Promise<void> => {
      await call(config.eventApiPath(eventId), "transactionBatch", insertCompetitorRunsRpcParams(...args));
    },

    /** SI numbers in the event's table of rented cards. */
    listRentedCards: async (eventId: number): Promise<number[]> => {
      const table = createSqlTable(await query(eventId, RENTED_CARDS_QUERY));
      return Array.from({ length: table.rowCount() }, (_, i) => parse(number(), table.get(i, "siid")));
    },

    /** The last card read out for the run, undefined when there is none. */
    getRunCard: async (eventId: number, runId: number): Promise<ReadCard | undefined> =>
      parseReadCard(await query(eventId, runCardQuery(runId))),

    /** The competitor's runs by stage ID, without the competitor's name and registration. */
    listCompetitorRuns: async (eventId: number, competitorId: number): Promise<Map<number, RunRow>> =>
      parseStageRunRows(await query(eventId, competitorRunsQuery(competitorId))),

    /** IDs of the competitor's runs in all the stages. */
    listCompetitorRunIds: async (eventId: number, competitorId: number): Promise<number[]> => {
      const table = createSqlTable(await query(eventId, competitorRunIdsQuery(competitorId)));
      return Array.from({ length: table.rowCount() }, (_, i) => parse(number(), table.get(i, "id")));
    },

    /** Deletes the competitor with the runs in a single transaction, see `deleteCompetitorRpcParams`. */
    deleteCompetitor: async (eventId: number, competitorId: number, runIds: number[]): Promise<void> => {
      await call(config.eventApiPath(eventId), "transactionBatch", deleteCompetitorRpcParams(competitorId, runIds));
    },

    /** @param ownerId when set, only this user's late entries */
    listLateEntries: async (eventId: number, stage: number, ownerId: string | undefined): Promise<RunnerEntryRow[]> =>
      parseRunnerEntryRows(await query(eventId, lateEntriesQuery(stage, ownerId))),

    /** One late entry of the stage, undefined when it is not there or not owned by `ownerId` (when set). */
    getLateEntry: async (eventId: number, stage: number, ownerId: string | undefined, changeId: number): Promise<RunnerEntryRow | undefined> =>
      parseRunnerEntryRows(await query(eventId, lateEntriesQuery(stage, ownerId, changeId)))[0],

    /** Finds the runner in the registrations, throws when there is not exactly one. */
    findRegistration: async (eventId: number, registration: string): Promise<Registration> => {
      const table = createSqlTable(await query(eventId, registrationQuery(registration)));
      if (table.rowCount() === 0) throw new Error(`No record found for registration ${registration}`);
      if (table.rowCount() > 1) throw new Error(`Multiple records found for registration ${registration}`);
      return {
        firstname: table.get(0, "firstname")?.toString(),
        lastname: table.get(0, "lastname")?.toString(),
        siid: optionalNumber(table.get(0, "siid")),
      };
    },

    /** Registrations matching a part of the name or registration, the best ones first. */
    searchRegistrations: async (eventId: number, text: string): Promise<Registration[]> => {
      const table = createSqlTable(await query(eventId, searchRegistrationsQuery(text)));
      return Array.from({ length: table.rowCount() }, (_, i) => ({
        registration: table.get(i, "registration")?.toString(),
        firstname: table.get(i, "firstname")?.toString(),
        lastname: table.get(i, "lastname")?.toString(),
        siid: optionalNumber(table.get(i, "siid")),
      }));
    },

    /** Creates (no `changeId`) or updates a late entry. */
    updateLateEntry: async (eventId: number, stageId: number, changeId: number | undefined, lateEntry: LateEntry): Promise<void> => {
      await call(config.eventApiPath(eventId), "updateLateEntry", lateEntryRpcParams(stageId, changeId, lateEntry));
    },
  };
}

export type QxEventApi = ReturnType<typeof useQxEventApi>;
