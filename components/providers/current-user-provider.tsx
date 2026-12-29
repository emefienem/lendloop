"use client";

import { useConvexAuth, useMutation, useQuery } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useState,
  type ReactNode,
} from "react";
import { api } from "@/convex/_generated/api";

export type CurrentUser = NonNullable<FunctionReturnType<typeof api.users.me>>;

export type CurrentUserState =
  | { status: "loading" }
  | { status: "signed-out" }
  | { status: "error"; retry: () => void }
  | { status: "ready"; user: CurrentUser };

const CurrentUserContext = createContext<CurrentUserState>({
  status: "loading",
});

/**
 * Provisions the signed-in user's Convex record (users.ensure) once Convex
 * has accepted the Clerk token, then exposes the record. The server decides
 * everything stored; this only triggers it. UI gating on `role` is cosmetic:
 * every privileged Convex function checks the role itself.
 */
export function CurrentUserProvider({ children }: { children: ReactNode }) {
  const { isLoading, isAuthenticated } = useConvexAuth();
  const ensureUser = useMutation(api.users.ensure);
  const me = useQuery(api.users.me, isAuthenticated ? {} : "skip");
  const [attempt, setAttempt] = useState(0);
  const [failedAttempt, setFailedAttempt] = useState<number | null>(null);

  useEffect(() => {
    if (!isAuthenticated) return;
    ensureUser().catch((error: unknown) => {
      console.error("Account provisioning failed", error);
      setFailedAttempt(attempt);
    });
  }, [isAuthenticated, ensureUser, attempt]);

  const retry = useCallback(() => setAttempt((n) => n + 1), []);

  let state: CurrentUserState;
  if (isLoading) state = { status: "loading" };
  else if (!isAuthenticated) state = { status: "signed-out" };
  else if (me) state = { status: "ready", user: me };
  else if (failedAttempt === attempt) state = { status: "error", retry };
  else state = { status: "loading" };

  return (
    <CurrentUserContext.Provider value={state}>
      {children}
    </CurrentUserContext.Provider>
  );
}

export function useCurrentUser(): CurrentUserState {
  return useContext(CurrentUserContext);
}
