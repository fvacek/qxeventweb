import { describe, expect, it, vi } from "vitest";
import { createEmitter } from "./emitter";

describe("createEmitter", () => {
  it("calls subscribed handlers until removed", () => {
    const emitter = createEmitter<number>();
    const handler = vi.fn();
    const off = emitter.subscribe(handler);
    emitter.emit(1);
    off();
    emitter.emit(2);
    expect(handler.mock.calls).toEqual([[1]]);
  });

  it("does not replay past events to new handlers", () => {
    const emitter = createEmitter<number>();
    emitter.emit(1);
    const handler = vi.fn();
    emitter.subscribe(handler);
    expect(handler).not.toHaveBeenCalled();
  });

  it("keeps calling other handlers when one throws", () => {
    const emitter = createEmitter<number>();
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
    const handler = vi.fn();
    emitter.subscribe(() => { throw new Error("boom"); });
    emitter.subscribe(handler);
    emitter.emit(1);
    expect(handler).toHaveBeenCalledWith(1);
    consoleError.mockRestore();
  });
});
