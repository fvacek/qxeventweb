import { getOwner, onCleanup } from "solid-js";

export type Handler<T> = (value: T) => void;

/** Registers a handler for the lifetime of the current reactive owner (component / effect). */
export type Listen<T> = (handler: Handler<T>) => void;

/**
 * Event channel for notifications such as `recchng`.
 *
 * Unlike a signal it keeps no last value, so a handler registered later (e.g. a remounted tab)
 * is not called with an old event, and a handler is never tracked as a reactive dependency.
 */
export function createEmitter<T>() {
  const handlers = new Set<Handler<T>>();

  const emit = (value: T) => {
    for (const handler of [...handlers]) {
      try {
        handler(value);
      } catch (error) {
        console.error("Event handler failed:", error);
      }
    }
  };

  /** Returns a function removing the handler. */
  const subscribe = (handler: Handler<T>) => {
    handlers.add(handler);
    return () => { handlers.delete(handler); };
  };

  const listen: Listen<T> = (handler) => {
    const off = subscribe(handler);
    if (getOwner()) onCleanup(off);
  };

  return { emit, subscribe, listen };
}
