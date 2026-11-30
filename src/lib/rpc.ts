import { ERROR_CODE, ErrorCode, RpcMessage, RpcValue, ShvRI, WsClient, type ErrorMap } from "libshv-js";
import { onCleanup } from "solid-js";

export const callRpcMethod = async (
  client: WsClient | null,
  shvPath: string,
  method: string,
  params?: RpcValue,
): Promise<RpcValue> => {
  if (!client) {
    throw new Error("WebSocket client is not available");
  }
  const result = await client.callRpcMethod(shvPath, method, params, { requestUserId: true });
  if (result instanceof Error) {
    console.error("RPC error:", result);
    throw new Error(result.message);
  }
  return result;
};

export const sendRpcMessage = (
  client: WsClient | null,
  msg: RpcMessage
) => {
  if (!client) {
    throw new Error("WebSocket client is not available");
  }
  client.sendRpcMessage(msg);
};

let subscriberSeq = 0;

/**
 * Subscribes `callback` to the `ri` signal for the lifetime of the current reactive owner.
 *
 * libshv-js `subscribe` is async and registers the subscription only after the broker confirms it,
 * so an `unsubscribe` issued before that finds nothing and the subscription would leak. The cleanup
 * therefore waits for the subscribe to settle, and the callback is muted as soon as the owner is disposed.
 * Each call gets its own subscriber name, so overlapping subscriptions of the same signal (e.g. a
 * remounted component) don't replace or remove each other's callbacks.
 */
export const subscribeSignal = (
  client: WsClient,
  ri: ShvRI,
  callback: (path: string, signal: string, param?: RpcValue) => void,
): void => {
  const subscriber = `qxeventweb-${++subscriberSeq}`;
  let disposed = false;
  const subscribed = client
    .subscribe(subscriber, ri, (path, signal, param) => {
      if (!disposed) callback(path, signal, param);
    })
    .then(() => true, (error: unknown) => {
      console.error(`Error subscribing to ${ri.asString()}:`, error);
      return false;
    });
  onCleanup(() => {
    disposed = true;
    void subscribed.then(ok => { if (ok) return client.unsubscribe(subscriber, ri); }).catch((error: unknown) => {
      console.error(`Error unsubscribing from ${ri.asString()}:`, error);
    });
  });
};

/**
 * Whether a WsClient `onConnectionFailure` error means the broker rejected the login, so retrying it is pointless.
 *
 * libshv-js reports through `onConnectionFailure` only an RPC error answering the `hello` / `login` handshake
 * (an unreachable broker shows as a close instead). The broker rejects a login with a generic error code
 * (`MethodCallException`, e.g. "Invalid login credentials."), so any handshake error counts as a rejection,
 * except a timeout or cancellation, which may be transient.
 */
export function isLoginRejected(error: Error): boolean {
  const code = (error as { err_info?: ErrorMap }).err_info?.[ERROR_CODE];
  if (typeof code !== "number") return false;
  return code !== ErrorCode.MethodCallTimeout && code !== ErrorCode.MethodCallCancelled;
}
