import { describe, expect, it } from "vitest";
import { MethodCallCancelled, MethodCallException, MethodCallTimeout } from "libshv-js";
import { isLoginRejected } from "./rpc";

describe("isLoginRejected", () => {
  it("takes a handshake error answer as a rejection", () => {
    expect(isLoginRejected(new MethodCallException("Invalid login credentials."))).toBe(true);
    expect(isLoginRejected(new MethodCallException("Google login is not supported on this broker."))).toBe(true);
  });

  it("takes a timeout, cancellation or non-RPC error as transient", () => {
    expect(isLoginRejected(new MethodCallTimeout("Method call timed out"))).toBe(false);
    expect(isLoginRejected(new MethodCallCancelled("cancelled"))).toBe(false);
    expect(isLoginRejected(new Error("socket error"))).toBe(false);
  });
});
