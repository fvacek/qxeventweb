import { createEffect, createSignal, onCleanup, untrack, type Accessor, type Setter } from "solid-js";

export function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/**
 * Returns a function calling `fn` once no further call came within `ms`.
 * A pending call is dropped when the reactive owner is disposed.
 */
export function createDebounced(fn: () => void, ms: number): () => void {
  let timer: ReturnType<typeof setTimeout> | undefined;
  onCleanup(() => clearTimeout(timer));
  return () => {
    clearTimeout(timer);
    timer = setTimeout(fn, ms);
  };
}

export type LiveRows<R> = {
  rows: Accessor<R[]>;
  /** For patching the loaded rows, e.g. from recchng. */
  setRows: Setter<R[]>;
  loading: Accessor<boolean>;
  /** Message of the last failed load, empty after a successful one. */
  error: Accessor<string>;
  /** Loads again with the current args, nothing while they are undefined. */
  reload: () => void;
};

/**
 * Rows loaded by `load(args)`, reloaded whenever `args` changes.
 *
 * `args` is tracked; it returns undefined while the rows cannot be loaded (not connected,
 * nothing selected), the rows loaded before are kept then.
 * Only the latest load updates the state, so a slow response for previous args (e.g. another class)
 * can't overwrite a newer one.
 */
export function createLiveRows<A, R>(options: {
  args: () => A | undefined;
  load: (args: A) => Promise<R[]>;
  /** Called on the latest load's failure, e.g. to show a toast. */
  onError?: (error: unknown) => void;
  /** Called with the latest load's rows. */
  onLoaded?: (rows: R[]) => void;
}): LiveRows<R> {
  const [rows, setRows] = createSignal<R[]>([]);
  const [loading, setLoading] = createSignal(false);
  const [error, setError] = createSignal("");
  let seq = 0;

  const run = async (args: A) => {
    const current = ++seq;
    setLoading(true);
    try {
      const loaded = await options.load(args);
      if (current !== seq) return;
      setRows(() => loaded);
      setError("");
      options.onLoaded?.(loaded);
    } catch (e) {
      if (current !== seq) return;
      console.error("Load failed:", e);
      setError(errorMessage(e));
      options.onError?.(e);
    } finally {
      if (current === seq) setLoading(false);
    }
  };

  const reload = () => {
    const args = untrack(options.args);
    if (args !== undefined) void run(args);
  };

  createEffect(() => {
    const args = options.args();
    // Untracked, so the signals the load reads before its first await don't become dependencies.
    if (args !== undefined) untrack(() => void run(args));
  });

  return { rows, setRows, loading, error, reload };
}
