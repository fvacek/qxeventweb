import { For, Show, createMemo, createSignal } from "solid-js";
import { useWsClient } from "~/context/WsClient";
import { useAuth } from "~/context/AuthContext";
import { eventName, isEventOrganizer } from "~/lib/eventConfig";
import { createOpenedEvent } from "~/stores/openedEvent";
import { Tabs, TabsList, TabsTrigger, TabsContent } from "~/components/ui/tabs";
import { StageControl } from "~/components/StageControl";
import EventInfoTab from "~/components/EventInfoTab";
import StartTab from "~/components/StartTab";
import ResultsTab from "~/components/ResultsTab";
import LateEntriesTab from "~/components/LateEntriesTab";
import RunsTab from "~/components/RunsTab";

interface EventProps {
  event_id_str: string;
}

const OpenedEvent = (props: EventProps) => {
  const { status } = useWsClient();
  const { user } = useAuth();

  // Derived from the route param, so navigating to another event reloads instead of keeping the old one.
  const eventId = () => parseInt(props.event_id_str);
  const { eventConfig, eventRecord, workingStage, setWorkingStage, loading, error, onRecchng } = createOpenedEvent(eventId);
  const [activeTab, setActiveTab] = createSignal("start");

  const isOrganizer = createMemo(() => isEventOrganizer(eventRecord(), user()?.email));
  // The Runs tab disappears when the user signs out or loses the organizer role, even while it is open.
  const shownTab = () => activeTab() === "runs" && !isOrganizer() ? "start" : activeTab();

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
          <Tabs value={shownTab()} onChange={setActiveTab} class="w-full">
            <TabsList class="flex w-full flex-row">
              <TabsTrigger value="start">Start</TabsTrigger>
              <TabsTrigger value="results">Results</TabsTrigger>
              <TabsTrigger value="event-info">Event info</TabsTrigger>
              <TabsTrigger value="late_entries" disabled={!user()}>Late entries</TabsTrigger>
              <Show when={isOrganizer()}>
                <TabsTrigger value="runs">Runs</TabsTrigger>
              </Show>
            </TabsList>

            <TabsContent value="event-info" class="space-y-4">
              <EventInfoTab eventConfig={eventConfig} eventRecord={eventRecord} />
            </TabsContent>

            <TabsContent value="start" class="space-y-4">
              <StartTab
                eventId={eventId()}
                eventConfig={() => eventConfig}
                eventRecord={eventRecord}
                currentStage={() => eventConfig.currentStage}
                workingStage={workingStage}
                onRecchng={onRecchng}
                onNewLateEntrySaved={() => setActiveTab("late_entries")}
              />
            </TabsContent>

            <TabsContent value="results" class="space-y-4">
              <ResultsTab eventId={eventId()} eventConfig={() => eventConfig} workingStage={workingStage} onRecchng={onRecchng} />
            </TabsContent>

            <TabsContent value="late_entries" class="space-y-4">
              <LateEntriesTab
                eventId={eventId()}
                eventConfig={() => eventConfig}
                eventRecord={eventRecord}
                currentStage={() => eventConfig.currentStage}
                workingStage={workingStage}
                onRecchng={onRecchng}
              />
            </TabsContent>

            <TabsContent value="runs" class="space-y-4">
              <RunsTab eventId={eventId()} eventConfig={() => eventConfig} eventRecord={eventRecord} workingStage={workingStage} onRecchng={onRecchng} />
            </TabsContent>
          </Tabs>
        </div>
      )}
    </div>
  );
};

export default OpenedEvent;
