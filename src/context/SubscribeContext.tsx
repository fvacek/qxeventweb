import {
  createContext,
  createSignal,
  useContext,
  JSX,
  createEffect,
  Accessor,
} from "solid-js";
import { ShvRI } from "libshv-js";
import { parse } from "valibot";
import { useWsClient } from "./WsClient";
import { useAppConfig } from "./AppConfig";
import { RecChng, RecChngSchema } from "~/schema/rpc-sql-schema";
import { subscribeSignal } from "~/lib/rpc";

interface SubscribeContextValue {
  recchngReceived: Accessor<RecChng | null>;
}

const SubscribeContext = createContext<SubscribeContextValue>();

export function SubscribeProvider(props: { children: JSX.Element }) {
  const { wsClient, status } = useWsClient();
  const appConfig = useAppConfig();
  const [recchngReceived, setRecchngReceived] = createSignal<RecChng | null>(null);

  createEffect(() => {
    if (status() === "Connected") {
      const client = wsClient()!;

      // Subscribe to qxEvent SQL path (used by Events)
      console.log("Subscribing SQL recchng", appConfig.qxeventdPath);

      subscribeSignal(client, new ShvRI(`${appConfig.qxeventdPath}/sql:*:recchng`), (path, method, param) => {
        console.log("Received signal:", path, method, param);
        try {
          const recchng: RecChng = parse(RecChngSchema, param);
          console.log("recchng:", recchng);
          setRecchngReceived(recchng);
        } catch (error) {
          console.error("Error parsing recchng:", error);
        }
      });
    }
  });

  const contextValue: SubscribeContextValue = {
    recchngReceived,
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
