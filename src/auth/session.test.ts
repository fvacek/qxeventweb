import { describe, expect, it } from "vitest";
import { authTransition, brokerUrlWithToken, type AuthState, type Login } from "./session";

const ANON = "ws://broker:3777/?user=test&password=test";
const alice: Login = { user: { email: "a@example.com", name: "Alice" }, url: "ws://broker:3777/?token=A" };
const none: AuthState = { session: null, pending: null };

describe("brokerUrlWithToken", () => {
  it("replaces the plain login by the token", () => {
    const url = new URL(brokerUrlWithToken(ANON, "oauth2-google:x y"));
    expect(url.searchParams.get("user")).toBeNull();
    expect(url.searchParams.get("password")).toBeNull();
    expect(url.searchParams.get("token")).toBe("oauth2-google:x y");
  });

  it("rejects an invalid broker URL", () => {
    expect(() => brokerUrlWithToken("not a url", "t")).toThrow();
  });
});

describe("authTransition", () => {
  const signingIn: AuthState = { session: null, pending: alice };
  const signedIn: AuthState = { session: alice, pending: null };

  it("keeps a sign-in pending while connecting", () => {
    expect(authTransition(signingIn, "Connecting", alice.url)).toEqual({ state: signingIn });
  });

  it("signs in once the token connection is established", () => {
    expect(authTransition(signingIn, "Connected", alice.url)).toEqual({
      state: signedIn,
      event: { type: "signedIn", user: alice.user },
    });
  });

  it("does not sign in on a connection with another URL", () => {
    expect(authTransition(signingIn, "Connected", ANON)).toEqual({ state: none });
  });

  it("ends the sign-in on a rejection or any other failure", () => {
    expect(authTransition(signingIn, "AuthError", alice.url)).toEqual({ state: none, event: { type: "signInFailed", rejected: true } });
    expect(authTransition(signingIn, "Error", alice.url)).toEqual({ state: none, event: { type: "signInFailed", rejected: false } });
  });

  it("signs out when the broker rejects the token later, e.g. on a reconnect", () => {
    expect(authTransition(signedIn, "AuthError", alice.url)).toEqual({ state: none, event: { type: "signedOut" } });
  });

  it("stays signed in across a transient disconnect", () => {
    expect(authTransition(signedIn, "Disconnected", alice.url).state).toBe(signedIn);
    expect(authTransition(signedIn, "Error", alice.url).state).toBe(signedIn);
  });

  it("drops the user when the connection switches to another login", () => {
    expect(authTransition(signedIn, "Connecting", ANON)).toEqual({ state: none });
  });

  it("does nothing while signed out", () => {
    expect(authTransition(none, "AuthError", ANON)).toEqual({ state: none });
  });
});
