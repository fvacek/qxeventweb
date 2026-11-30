import { describe, expect, it } from "vitest";
import { createRoot, createSignal } from "solid-js";
import { createLiveRows } from "./reactive";

const deferred = <T,>() => {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>(r => { resolve = r; });
  return { promise, resolve };
};
const flush = () => new Promise(r => setTimeout(r));

describe("createLiveRows", () => {
  it("loads when args are set and keeps only the latest load's rows", async () => {
    const pending = new Map<string, ReturnType<typeof deferred<string[]>>>();
    const [cls, setCls] = createSignal<string | undefined>(undefined);
    const live = createRoot(() => createLiveRows({
      args: () => cls(),
      load: (c: string) => { const d = deferred<string[]>(); pending.set(c, d); return d.promise; },
    }));
    await flush();
    expect(pending.size).toBe(0);

    setCls("A");
    setCls("B");
    await flush();
    expect(live.loading()).toBe(true);

    pending.get("B")!.resolve(["b"]);
    await flush();
    pending.get("A")!.resolve(["a"]);
    await flush();
    expect(live.rows()).toEqual(["b"]);
    expect(live.loading()).toBe(false);
  });
});
