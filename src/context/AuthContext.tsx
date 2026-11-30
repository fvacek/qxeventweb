import {
  createContext,
  useContext,
  ParentProps,
  createSignal,
  createEffect,
  createMemo,
  untrack,
  Accessor,
} from "solid-js";
import { useWsClient } from "./WsClient";
import { useAppConfig } from "./AppConfig";
import { showToast } from "~/components/ui/toast";
import { logoutService } from "~/auth/logout";
import { authTransition, brokerUrlWithToken, type AuthState, type AuthUser } from "~/auth/session";

export type { AuthUser } from "~/auth/session";

interface AuthContextType {
  /** Signed-in user, set only while the broker connection carries their accepted token. */
  user: Accessor<AuthUser | null>;
  /** User whose sign-in waits for the broker to accept the token. */
  pendingUser: Accessor<AuthUser | null>;
  /** Connects with the sign-in `token`, `user` is signed in once the broker accepts it. */
  signIn: (token: string, user: AuthUser) => void;
  /** Signs out and reconnects without the token. */
  signOut: () => Promise<void>;
}

const AuthContext = createContext<AuthContextType>();

/** Owns the sign-in state and keeps it in line with the broker connection's login, see `authTransition`. */
export const AuthProvider = (props: ParentProps) => {
  const [auth, setAuth] = createSignal<AuthState>({ session: null, pending: null });
  const { status, connectionUrl, failureMessage, reconnectWithNewUrl } = useWsClient();
  const appConfig = useAppConfig();

  const reconnectAnonymously = () => reconnectWithNewUrl(appConfig.brokerUrl);

  const signIn = (token: string, user: AuthUser) => {
    let url: string;
    try {
      url = brokerUrlWithToken(appConfig.brokerUrl, token);
    } catch (error) {
      showToast({ title: "Sign in failed", description: (error as Error).message, variant: "destructive" });
      return;
    }
    setAuth(prev => ({ ...prev, pending: { user, url } }));
    reconnectWithNewUrl(url);
  };

  const signOut = async () => {
    await logoutService.logout();
    setAuth({ session: null, pending: null });
    reconnectAnonymously();
  };

  createEffect(() => {
    const st = status();
    const { state, event } = untrack(() => authTransition(auth(), st, connectionUrl()));
    setAuth(state);

    switch (event?.type) {
      case "signedIn":
        showToast({ title: "Sign in successful", description: `Welcome, ${event.user.name}!`, variant: "success" });
        break;
      case "signInFailed": {
        const message = untrack(failureMessage);
        showToast({
          title: "Sign in failed",
          description: event.rejected ? `The server rejected the sign-in: ${message}` : message,
          variant: "destructive",
        });
        reconnectAnonymously();
        break;
      }
      case "signedOut":
        showToast({
          title: "Signed out",
          description: "The sign-in was rejected by the server, please sign in again.",
          variant: "warning",
        });
        reconnectAnonymously();
        break;
    }
  });

  // Memos, so readers of the user are not notified when only the pending sign-in changes.
  const value: AuthContextType = {
    user: createMemo(() => auth().session?.user ?? null),
    pendingUser: createMemo(() => auth().pending?.user ?? null),
    signIn,
    signOut,
  };

  return (
    <AuthContext.Provider value={value}>
      {props.children}
    </AuthContext.Provider>
  );
};

export const useAuth = () => {
  const context = useContext(AuthContext);
  if (!context) {
    throw new Error("useAuth must be used within an AuthProvider");
  }
  return context;
};
