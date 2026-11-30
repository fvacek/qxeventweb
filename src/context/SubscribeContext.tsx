import {
  createContext,
  useContext,
  JSX,
  createEffect,
} from "solid-js";
import { ShvRI } from "libshv-js";
import { parse } from "valibot";
import { useWsClient } from "./WsClient";
import { useAppConfig } from "./AppConfig";
import { RecChng, RecChngSchema } from "~/schema/rpc-sql-schema";
import { subscribeSignal } from "~/lib/rpc";
import { createEmitter, type Listen } from "~/lib/emitter";

interface SubscribeContextValue {
  /** Calls the handler for each qxeventd SQL `recchng` while the calling component lives. */
  onRecchng: Listen<RecChng>;
}

const SubscribeContext = createContext<SubscribeContextValue>();

export function SubscribeProvider(props: { children: JSX.Element }) {
  const { wsClient, status } = useWsClient();
  const appConfig = useAppConfig();
  const recchng = createEmitter<RecChng>();

  createEffect(() => {
    if (status() === "Connected") {
      const client = wsClient()!;

      // Subscribe to qxEvent SQL path (used by Events)
      console.log("Subscribing SQL recchng", appConfig.qxeventdPath);

      subscribeSignal(client, new ShvRI(`${appConfig.qxeventdPath}/sql:*:recchng`), (path, method, param) => {
        console.log("Received signal:", path, method, param);
        let parsed: RecChng;
        try {
          parsed = parse(RecChngSchema, param);
        } catch (error) {
          console.error("Error parsing recchng:", error);
          return;
        }
        console.log("recchng:", parsed);
        recchng.emit(parsed);
      });
    }
  });

  const contextValue: SubscribeContextValue = {
    onRecchng: recchng.listen,
  };

  return (
    <SubscribeContext.Provider value={contextValue}>
      {props.children}
    </SubscribeContext.Provider>
  );
}

export function useSubscribe(): SubscribeContextValue {
  const context = useContext(SubscribeContext);
  if (!context) {
    throw new Error("useSubscribe must be used within a SubscribeProvider");
  }
  return context;
}
