import {
  createContext,
  useContext,
  ParentProps,
  createSignal,
  createEffect,
  untrack,
  Accessor,
  Setter,
} from "solid-js";
import { useWsClient } from "./WsClient";
import { useAppConfig } from "./AppConfig";
import { showToast } from "~/components/ui/toast";

// Simplified user type with essential fields only
export interface AuthUser {
  email: string;
  name: string;
  avatar?: string;
}

interface AuthContextType {
  user: Accessor<AuthUser | null>;
  setUser: Setter<AuthUser | null>;
}

const AuthContext = createContext<AuthContextType>();

export const AuthProvider = (props: ParentProps) => {
  const [user, setUser] = createSignal<AuthUser | null>(null);
  const { status, reconnectWithNewUrl } = useWsClient();
  const appConfig = useAppConfig();

  // The broker identity is the sign-in token in the connection URL, not `user`.
  // When the broker rejects it (e.g. the token expired on an auto-reconnect),
  // the user is no longer signed in, so drop it and reconnect without the token.
  createEffect(() => {
    if (status() !== "AuthError") return;
    const signedIn = untrack(user);
    if (!signedIn) return;
    setUser(null);
    showToast({
      title: "Signed out",
      description: "The sign-in was rejected by the server, please sign in again.",
      variant: "warning",
    });
    reconnectWithNewUrl(appConfig.brokerUrl);
  });

  return (
    <AuthContext.Provider value={{ user, setUser }}>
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
