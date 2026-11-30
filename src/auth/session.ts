/** Signed-in user's data shown in the UI. */
export interface AuthUser {
  email: string;
  name: string;
  avatar?: string;
}

/** A user with the broker URL carrying their sign-in token. */
export type Login = { user: AuthUser; url: string };

/** `session` was accepted by the broker, `pending` waits for it. */
export type AuthState = { session: Login | null; pending: Login | null };

export type ConnectionStatus = "Connecting" | "Connected" | "Disconnected" | "Error" | "AuthError";

export type AuthEvent =
  | { type: "signedIn"; user: AuthUser }
  /** Sign-in ended without success, the connection has to go back to the anonymous login. */
  | { type: "signInFailed"; rejected: boolean }
  /** The broker rejected the signed-in user's token, the connection has to go back to the anonymous login. */
  | { type: "signedOut" };

/** The configured broker URL with the login replaced by the sign-in token. */
export function brokerUrlWithToken(brokerUrl: string, token: string): string {
  const url = URL.parse(brokerUrl);
  if (!url) throw new Error(`Invalid broker URL: ${brokerUrl}`);
  url.searchParams.delete("user");
  url.searchParams.delete("password");
  url.searchParams.set("token", token);
  return url.toString();
}

/**
 * Sign-in state after the connection to `url` got `status`.
 *
 * The broker identity is the token in the connection URL, so a user counts as signed in only
 * while the connection uses the URL their token was accepted on. Any failure of a pending sign-in
 * ends it, so the connection never carries the token of a user not shown as signed in.
 */
export function authTransition(state: AuthState, status: ConnectionStatus, url: string): { state: AuthState; event?: AuthEvent } {
  const { session, pending } = state;

  if (pending) {
    // The connection was switched to another URL meanwhile, the sign-in is gone with it.
    if (url !== pending.url) return { state: { session, pending: null } };
    if (status === "Connected") {
      return { state: { session: pending, pending: null }, event: { type: "signedIn", user: pending.user } };
    }
    if (status === "AuthError" || status === "Error") {
      return { state: { session, pending: null }, event: { type: "signInFailed", rejected: status === "AuthError" } };
    }
    return { state };
  }

  if (!session) return { state };
  // Connected with another login (e.g. the broker dialog), the user's token is not used anymore.
  if (url !== session.url) return { state: { session: null, pending } };
  if (status === "AuthError") return { state: { session: null, pending }, event: { type: "signedOut" } };
  return { state };
}
