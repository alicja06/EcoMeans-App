import {
  useCallback,
  createContext,
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { Platform } from "react-native";
import type { Session, User } from "@supabase/supabase-js";
import { supabase } from "@/lib/supabase";
import {
  checkAccountDeletionStatus,
  clearAccountDeletionOperation,
  clearAccountDeletionRecoveryHint,
  loadAccountDeletionOperation,
  type AccountDeletionOperation,
  type AccountDeletionStatus,
} from "@/lib/accountDeletion";
import {
  describeAccountDeletionError,
  finalizeAccountDeletionIfCompleted,
  recoverAccountDeletionAfterRestart,
} from "@/lib/accountDeletionLifecycle";

interface AuthContextType {
  session: Session | null;
  user: User | null;
  loading: boolean;
  signOut: (scope?: "global" | "local") => Promise<void>;
  deletionRecoveryStatus:
    | AccountDeletionStatus
    | "checking"
    | "unverified"
    | null;
  deletionRecoveryError: string | null;
  retryAccountDeletionRecovery: () => Promise<void>;
  finalizeAccountDeletion: (
    operation: AccountDeletionOperation,
  ) => Promise<AccountDeletionStatus>;
}

const AuthContext = createContext<AuthContextType | undefined>(undefined);

interface AuthProviderProps {
  children: ReactNode;
}

export function AuthProvider({ children }: AuthProviderProps) {
  const [session, setSession] = useState<Session | null>(null);
  const [loading, setLoading] = useState(true);
  const sessionRef = useRef<Session | null>(null);
  const finalizationPromises = useRef(
    new Map<string, Promise<AccountDeletionStatus>>(),
  );
  const [deletionRecovery, setDeletionRecovery] = useState<{
    userId: string;
    status: AccountDeletionStatus | "checking" | "unverified";
    error: string | null;
  } | null>(null);

  useLayoutEffect(() => {
    sessionRef.current = session;
  }, [session]);

  const updateDeletionRecovery = useCallback(
    (
      userId: string,
      status: AccountDeletionStatus | "checking" | "unverified",
      error: string | null = null,
    ) => {
      setDeletionRecovery({ userId, status, error });
    },
    [],
  );

  const finalizeAccountDeletion = useCallback(
    (operation: AccountDeletionOperation) => {
      const existingFinalization = finalizationPromises.current.get(
        operation.userId,
      );
      if (existingFinalization) return existingFinalization;

      let confirmedCompleted = false;
      const finalization = finalizeAccountDeletionIfCompleted(operation, {
        checkStatus: async (currentOperation) => {
          if (sessionRef.current?.user.id !== currentOperation.userId) {
            throw new Error(
              "The deletion operation does not match the session.",
            );
          }

          updateDeletionRecovery(currentOperation.userId, "checking");
          const status = await checkAccountDeletionStatus(currentOperation);

          if (sessionRef.current?.user.id !== currentOperation.userId) {
            throw new Error(
              "The session changed while checking deletion status.",
            );
          }

          confirmedCompleted = status === "completed";
          updateDeletionRecovery(currentOperation.userId, status);
          return status;
        },
        signOutLocally: async () => {
          if (sessionRef.current?.user.id !== operation.userId) {
            throw new Error("The session changed before local sign-out.");
          }

          const { error } = await supabase.auth.signOut({ scope: "local" });
          if (error) throw error;

          sessionRef.current = null;
          setDeletionRecovery(null);
          setSession(null);
          setLoading(false);
        },
        clearRecoveryHint: clearAccountDeletionRecoveryHint,
        clearOperation: clearAccountDeletionOperation,
      })
        .then((status) => {
          if (sessionRef.current?.user.id === operation.userId) {
            if (status === "completed") {
              updateDeletionRecovery(operation.userId, "completed");
            } else {
              updateDeletionRecovery(operation.userId, "pending");
            }
          }
          return status;
        })
        .catch(async (error: unknown) => {
          if (sessionRef.current?.user.id === operation.userId) {
            updateDeletionRecovery(
              operation.userId,
              confirmedCompleted ? "completed" : "unverified",
              confirmedCompleted
                ? "Usunięcie potwierdzono, ale nie udało się zakończyć lokalnego wylogowania."
                : await describeAccountDeletionError(error),
            );
          }
          throw error;
        });

      finalizationPromises.current.set(operation.userId, finalization);
      void finalization.then(
        () => finalizationPromises.current.delete(operation.userId),
        () => finalizationPromises.current.delete(operation.userId),
      );
      return finalization;
    },
    [updateDeletionRecovery],
  );

  useEffect(() => {
    let mounted = true;

    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange((_event, session) => {
      if (mounted) {
        if (sessionRef.current?.user.id !== session?.user.id) {
          setDeletionRecovery(null);
        }
        sessionRef.current = session;
        setSession(session);
        setLoading(false);
      }
    });

    supabase.auth.getSession().then(({ data, error }) => {
      if (!mounted) return;

      if (error) {
        console.error("Nie udało się pobrać sesji:", error.message);
      }

      if (sessionRef.current?.user.id !== data.session?.user.id) {
        setDeletionRecovery(null);
      }
      sessionRef.current = data.session;
      setSession(data.session);
      setLoading(false);
    });

    return () => {
      mounted = false;
      subscription.unsubscribe();
    };
  }, []);

  useEffect(() => {
    const currentUserId = session?.user.id;
    if (!currentUserId || Platform.OS === "web") {
      return;
    }

    const userId = currentUserId;
    let active = true;

    async function recoverCompletedDeletion() {
      let finalizationStarted = false;
      try {
        const status = await recoverAccountDeletionAfterRestart(userId, {
          loadOperation: loadAccountDeletionOperation,
          finalize: (operation) => {
            finalizationStarted = true;
            return finalizeAccountDeletion(operation);
          },
        });
        if (!active || sessionRef.current?.user.id !== userId) {
          return;
        }
        if (status === null) {
          setDeletionRecovery(null);
        }
      } catch (error) {
        if (
          active &&
          !finalizationStarted &&
          sessionRef.current?.user.id === userId
        ) {
          updateDeletionRecovery(
            userId,
            "unverified",
            "Nie udało się odczytać zapisanej operacji usuwania konta.",
          );
          console.error(
            "Nie udało się wznowić sprawdzania usunięcia konta:",
            error instanceof Error ? error.name : "Unknown error",
          );
        }
      }
    }

    void Promise.resolve().then(() => {
      if (!active || sessionRef.current?.user.id !== userId) return;
      return recoverCompletedDeletion();
    });
    return () => {
      active = false;
    };
  }, [session?.user.id, finalizeAccountDeletion, updateDeletionRecovery]);

  const retryAccountDeletionRecovery = useCallback(async () => {
    const userId = sessionRef.current?.user.id;
    if (!userId) return;

    let finalizationStarted = false;
    try {
      const status = await recoverAccountDeletionAfterRestart(userId, {
        loadOperation: loadAccountDeletionOperation,
        finalize: (operation) => {
          finalizationStarted = true;
          return finalizeAccountDeletion(operation);
        },
      });
      if (sessionRef.current?.user.id !== userId) return;
      if (status === null) setDeletionRecovery(null);
    } catch (error) {
      if (!finalizationStarted && sessionRef.current?.user.id === userId) {
        updateDeletionRecovery(
          userId,
          "unverified",
          "Nie udało się sprawdzić statusu usunięcia konta.",
        );
      }
      console.error(
        "Nie udało się ponowić sprawdzania usunięcia konta:",
        await describeAccountDeletionError(error),
      );
    }
  }, [finalizeAccountDeletion, updateDeletionRecovery]);

  async function signOut(scope: "global" | "local" = "global") {
    const { error } = await supabase.auth.signOut({ scope });

    if (error) {
      throw error;
    }

    sessionRef.current = null;
    setDeletionRecovery(null);
    setSession(null);
    setLoading(false);
  }

  const visibleDeletionRecovery =
    deletionRecovery?.userId === session?.user.id ? deletionRecovery : null;

  return (
    <AuthContext.Provider
      value={{
        session,
        user: session?.user ?? null,
        loading,
        signOut,
        deletionRecoveryStatus: visibleDeletionRecovery?.status ?? null,
        deletionRecoveryError: visibleDeletionRecovery?.error ?? null,
        retryAccountDeletionRecovery,
        finalizeAccountDeletion,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const context = useContext(AuthContext);

  if (!context) {
    throw new Error("useAuth musi być użyty wewnątrz AuthProvider.");
  }

  return context;
}
