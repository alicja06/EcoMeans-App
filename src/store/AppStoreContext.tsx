import {
  createContext,
  useCallback,
  useContext,
  useMemo,
  useReducer,
  useEffect,
  useLayoutEffect,
  useState,
  useRef,
  type ReactNode,
} from "react";
import { View, Pressable, StyleSheet } from "react-native";
import { AppText } from "@/components/ui/AppText";
import { fontFamilies } from "@/theme/typography";
import type {
  AppState,
  CleaningTask,
  CustomFrequencyRule,
  Frequency,
  HomeProfile,
  Profile,
  RoomId,
  ShoppingItem,
  TaskClass,
} from "@/types";

import { appReducer, type AppAction } from "@/store/appReducer";
import { createInitialState } from "@/data/initialState";
import { createId } from "@/lib/ids";
import { todayISO } from "@/lib/dates";
import { useHousehold } from "@/auth/HouseholdContext";
import { useAuth } from "@/auth/AuthContext";
import {
  isCurrentHouseholdRequest,
  isMissingSingleRowError,
} from "@/lib/householdResolution";
import {
  loadHouseholdSnapshot,
  type HouseholdSyncVersions,
} from "@/lib/householdSync";

import {
  saveHouseholdTask,
  deleteHouseholdTask,
  saveShoppingItem,
  deleteShoppingItem,
  clearBoughtShoppingItems as clearBoughtShoppingItemsRpc,
  updateHouseholdSettings,
  setTaskCompletion,
  applyHouseholdPlan,
} from "@/lib/householdWrites";

import {
  subscribeToHouseholdChanges,
  unsubscribeFromHouseholdChanges,
} from "@/lib/householdRealtime";

import { supabase } from "@/lib/supabase";

export interface NewTaskInput {
  roomId: RoomId;
  title: string;
  frequency: Frequency;
  customDays: number | null;
  customRule?: CustomFrequencyRule | null;
  startDate: string;
  minutes?: number;
  libraryId?: string | null;
  scheduleNote?: string | null;
  taskClass?: TaskClass;
}

export type TaskPatch = Partial<
  Pick<
    CleaningTask,
    | "title"
    | "roomId"
    | "frequency"
    | "customDays"
    | "dueDate"
    | "minutes"
    | "enabled"
    | "scheduleNote"
    | "customRule"
    | "taskClass"
  >
>;

export interface AppStore {
  state: AppState;
  loading: boolean;
  loadError: string | null;
  operationError: string | null;
  dismissOperationError: () => void;
  retryLoading: () => void;
  toggleTaskDone: (taskId: string) => void;
  addTask: (input: NewTaskInput) => Promise<boolean>;
  updateTask: (taskId: string, patch: TaskPatch) => Promise<boolean>;
  skipTask: (taskId: string) => void;
  postponeTask: (taskId: string) => void;
  deleteTask: (taskId: string) => void;
  toggleFavorite: (productId: string) => void;
  toggleSavedTip: (tipId: string) => void;
  addShoppingItem: (name: string, productId: string | null) => void;
  toggleShoppingItem: (itemId: string) => void;
  removeShoppingItem: (itemId: string) => void;
  clearBoughtShoppingItems: () => void;
  updateProfile: (patch: Partial<Profile>) => void;
  updateHome: (patch: Partial<HomeProfile>) => void;
  acceptPlan: (
    tasks: CleaningTask[],
    home: HomeProfile,
    excludedLibraryTaskIds?: string[],
  ) => Promise<boolean>;
  resetState: () => void;
}

const AppStoreContext = createContext<AppStore | null>(null);

function createEmptyState(): AppState {
  return createInitialState();
}

function readVersion(value: number | undefined): number {
  const version = Number(value);

  if (!Number.isSafeInteger(version) || version < 1) {
    throw new Error("Serwer nie zwrócił prawidłowego numeru wersji.");
  }

  return version;
}

function getErrorMessage(error: unknown): string {
  if (error instanceof Error) return error.message;

  if (
    error &&
    typeof error === "object" &&
    "message" in error &&
    typeof error.message === "string"
  ) {
    return error.message;
  }

  return "Nie udało się zapisać zmian.";
}

export function AppStoreProvider({ children }: { children: ReactNode }) {
  const {
    householdId,
    loading: householdLoading,
    refreshHousehold,
  } = useHousehold();
  const { user } = useAuth();
  const userId = user?.id;
  const currentLoadKey =
    householdId && userId
      ? `${userId}:${householdId}`
      : userId
        ? `${userId}:no-household`
        : null;
  const currentLoadKeyRef = useRef(currentLoadKey);
  useLayoutEffect(() => {
    currentLoadKeyRef.current = currentLoadKey;
  }, [currentLoadKey]);

  const [state, dispatch] = useReducer(appReducer, undefined, createEmptyState);

  const stateRef = useRef(state);

  const versionsRef = useRef<HouseholdSyncVersions>({
    household: 0,
    tasks: {},
    shoppingItems: {},
  });

  const [loadedStateKey, setLoadedStateKey] = useState<
    string | null | undefined
  >(undefined);

  const [loadError, setLoadError] = useState<string | null>(null);
  const [operationError, setOperationError] = useState<string | null>(null);
  const [retryCount, setRetryCount] = useState(0);

  const loadRequestRef = useRef(0);

  // Aktualizacja lokalnego stanu dopiero po potwierdzeniu zapisu.
  const commitAction = useCallback((action: AppAction): AppState => {
    const nextState = appReducer(stateRef.current, action);

    stateRef.current = nextState;
    dispatch(action);

    return nextState;
  }, []);

  // Pobranie pełnego stanu i wszystkich aktualnych wersji z Supabase.
  const refreshCloudState = useCallback(async () => {
    if (!householdId || !userId) return;

    const requestId = ++loadRequestRef.current;
    const requestKey = currentLoadKey;
    const isCurrentRequest = () =>
      isCurrentHouseholdRequest(
        requestId,
        loadRequestRef.current,
        requestKey,
        currentLoadKeyRef.current,
      );

    try {
      const snapshot = await loadHouseholdSnapshot(
        householdId,
        userId,
        createEmptyState(),
      );

      if (!isCurrentRequest()) return;

      versionsRef.current = snapshot.versions;
      stateRef.current = snapshot.state;

      dispatch({
        type: "reset",
        state: snapshot.state,
      });

      setLoadError(null);
      setLoadedStateKey(requestKey);
    } catch (error) {
      if (!isCurrentRequest()) return;

      if (isMissingSingleRowError(error)) {
        const householdResult = await refreshHousehold();
        if (
          householdResult.status === "none" ||
          householdResult.status === "stale" ||
          !isCurrentRequest()
        ) {
          return;
        }
      }

      console.error("Błąd pobierania danych gospodarstwa:", error);

      setLoadError(getErrorMessage(error));
      setLoadedStateKey(undefined);
    }
  }, [householdId, userId, currentLoadKey, refreshHousehold]);

  // Obsługa pierwszego pobrania danych i zmiany gospodarstwa.
  useEffect(() => {
    if (householdLoading) {
      return;
    }

    if (!householdId) {
      const requestId = ++loadRequestRef.current;

      versionsRef.current = {
        household: 0,
        tasks: {},
        shoppingItems: {},
      };

      const emptyState = createEmptyState();
      stateRef.current = emptyState;

      dispatch({
        type: "reset",
        state: emptyState,
      });

      let active = true;

      void Promise.resolve().then(() => {
        if (!active || requestId !== loadRequestRef.current) return;

        setLoadError(null);
        setOperationError(null);
        setLoadedStateKey(currentLoadKey);
      });

      return () => {
        active = false;
      };
    }

    if (!userId) {
      const requestId = ++loadRequestRef.current;
      let active = true;

      void Promise.resolve().then(() => {
        if (!active || requestId !== loadRequestRef.current) return;

        setLoadError("Nie udało się ustalić zalogowanego użytkownika.");
        setLoadedStateKey(undefined);
      });

      return () => {
        active = false;
      };
    }

    let active = true;

    void Promise.resolve().then(() => {
      if (!active) return;

      setLoadedStateKey(undefined);
      setLoadError(null);
      setOperationError(null);

      void refreshCloudState();
    });

    return () => {
      active = false;
      loadRequestRef.current += 1;
    };
  }, [
    householdId,
    householdLoading,
    userId,
    currentLoadKey,
    retryCount,
    refreshCloudState,
  ]);

  const stateReady =
    !householdLoading &&
    loadedStateKey === currentLoadKey;

  // Nasłuchiwanie zmian wprowadzonych przez innych domowników.
  useEffect(() => {
    if (householdLoading || !householdId || !userId || !stateReady) {
      return;
    }

    let refreshTimer: ReturnType<typeof setTimeout> | undefined;

    const scheduleRefresh = () => {
      if (refreshTimer) clearTimeout(refreshTimer);

      refreshTimer = setTimeout(() => {
        void refreshCloudState();
      }, 150);
    };

    const channel = subscribeToHouseholdChanges(
      householdId,
      scheduleRefresh,
      scheduleRefresh,
    );

    return () => {
      if (refreshTimer) clearTimeout(refreshTimer);
      void unsubscribeFromHouseholdChanges(channel);
    };
  }, [householdId, householdLoading, userId, stateReady, refreshCloudState]);

  const retryLoading = useCallback(() => {
    setRetryCount((count) => count + 1);
  }, []);

  const dismissOperationError = useCallback(() => {
    setOperationError(null);
  }, []);

  // Po błędzie nie ponawiamy zapisu automatycznie.
  // Najpierw pobieramy aktualny stan serwera.
  const handleWriteError = useCallback(
    async (error: unknown) => {
      console.error("Nie udało się zapisać zmian:", error);

      const message = getErrorMessage(error);

      await refreshCloudState();

      if (message.includes("VERSION_CONFLICT")) {
        setOperationError(
          "Ktoś zmienił te dane w międzyczasie. Pobraliśmy najnowszy stan. Sprawdź dane i spróbuj ponownie.",
        );
      } else {
        setOperationError(`Nie udało się zapisać zmian. ${message}`);
      }
    },
    [refreshCloudState],
  );

  // Wspólna obsługa zapisu zadania.
  const persistTaskAction = useCallback(
    async (action: AppAction, taskId: string) => {
      if (!householdId) {
        commitAction(action);
        setOperationError(null);
        return true;
      }

      try {
        const currentTask = stateRef.current.tasks.find(
          (task) => task.id === taskId,
        );

        if (!currentTask) return false;

        const expectedVersion = versionsRef.current.tasks[taskId];

        if (expectedVersion === undefined) {
          throw new Error("Brakuje wersji zadania. Odśwież dane.");
        }

        const nextState = appReducer(stateRef.current, action);

        const updatedTask = nextState.tasks.find((task) => task.id === taskId);

        if (!updatedTask) {
          throw new Error("Nie udało się przygotować zmiany zadania.");
        }

        if (action.type === "updateTask") {
          const settingsResult = await updateHouseholdSettings(
            householdId,
            versionsRef.current.household,
            nextState.home,
            nextState.excludedLibraryTaskIds ?? [],
          );
          versionsRef.current.household = readVersion(settingsResult.row_version);
        }

        const result = await saveHouseholdTask(
          householdId,
          updatedTask,
          expectedVersion,
        );

        versionsRef.current.tasks[taskId] = readVersion(result.row_version);

        stateRef.current = nextState;
        dispatch(action);
        setOperationError(null);
        return true;
      } catch (error) {
        await handleWriteError(error);
        return false;
      }
    },
    [householdId, commitAction, handleWriteError, setOperationError],
  );

  // Wykonanie zadania i cofnięcie wykonania.
  const toggleTaskDone = useCallback(
    async (taskId: string) => {
      if (!householdId) return;

      const currentState = stateRef.current;
      const task = currentState.tasks.find((item) => item.id === taskId);

      if (!task) return;

      const today = todayISO();
      const isUndo = task.lastDoneDate === today;

      const existingHistory = isUndo
        ? currentState.history.find(
            (entry) => entry.taskId === taskId && entry.doneDate === today,
          )
        : undefined;

      if (isUndo && !existingHistory) {
        setOperationError(
          "Nie znaleziono wpisu historii potrzebnego do cofnięcia wykonania.",
        );
        return;
      }

      const historyId = isUndo ? existingHistory!.id : createId();

      const action: AppAction = {
        type: "toggleTaskDone",
        taskId,
        today,
        historyId,
      };

      try {
        const expectedVersion = versionsRef.current.tasks[taskId];

        if (expectedVersion === undefined) {
          throw new Error("Brakuje wersji zadania. Odśwież dane.");
        }

        const nextState = appReducer(currentState, action);

        const nextTask = nextState.tasks.find((item) => item.id === taskId);

        if (!nextTask) {
          throw new Error("Nie udało się przygotować zmiany zadania.");
        }

        const result = await setTaskCompletion({
          householdId,
          taskClientId: taskId,
          expectedVersion,
          historyClientId: historyId,
          completedDate: today,
          nextDueDate: isUndo ? null : nextTask.dueDate,
          previousDueDate: task.previousDueDate ?? task.dueDate,
          undo: isUndo,
        });

        versionsRef.current.tasks[taskId] = readVersion(result.row_version);

        stateRef.current = nextState;
        dispatch(action);
      } catch (error) {
        await handleWriteError(error);
      }
    },
    [householdId, handleWriteError],
  );

  const addTask = useCallback(
    async (input: NewTaskInput) => {
      const task: CleaningTask = {
        id: createId(),
        roomId: input.roomId,
        title: input.title,
        frequency: input.frequency,
        customDays: input.frequency === "custom" ? input.customDays : null,
        customRule: input.customRule ?? null,
        dueDate: input.startDate,
        lastDoneDate: null,
        previousDueDate: null,
        minutes: input.minutes ?? 15,
        enabled: true,
        libraryId: input.libraryId ?? null,
        scheduleNote: input.scheduleNote ?? null,
        taskClass: input.taskClass ?? "regular",
        source: "user",
      };

      const action: AppAction = {
        type: "addTask",
        task,
      };

      if (!householdId) {
        commitAction(action);
        setOperationError(null);
        return true;
      }

      try {
        const nextState = appReducer(stateRef.current, action);
        const settingsResult = await updateHouseholdSettings(
          householdId,
          versionsRef.current.household,
          nextState.home,
          nextState.excludedLibraryTaskIds ?? [],
        );
        versionsRef.current.household = readVersion(settingsResult.row_version);
        const result = await saveHouseholdTask(householdId, task, null);

        versionsRef.current.tasks[task.id] = readVersion(result.row_version);

        stateRef.current = nextState;
        dispatch(action);
        setOperationError(null);
        return true;
      } catch (error) {
        await handleWriteError(error);
        return false;
      }
    },
    [householdId, commitAction, handleWriteError, setOperationError],
  );

  const updateTask = useCallback(
    (taskId: string, patch: TaskPatch) => {
      const next = { ...patch };

      if (next.frequency && next.frequency !== "custom") {
        next.customDays = null;
      }

      return persistTaskAction(
        {
          type: "updateTask",
          taskId,
          patch: next,
        },
        taskId,
      );
    },
    [persistTaskAction],
  );

  const skipTask = useCallback(
    (taskId: string) =>
      persistTaskAction(
        {
          type: "skipTask",
          taskId,
          today: todayISO(),
        },
        taskId,
      ),
    [persistTaskAction],
  );

  const postponeTask = useCallback(
    (taskId: string) =>
      persistTaskAction(
        {
          type: "postponeTask",
          taskId,
          today: todayISO(),
        },
        taskId,
      ),
    [persistTaskAction],
  );

  const deleteTask = useCallback(
    async (taskId: string) => {
      if (!householdId) {
        commitAction({ type: "deleteTask", taskId });
        return;
      }

      try {
        const expectedVersion = versionsRef.current.tasks[taskId];

        if (expectedVersion === undefined) {
          throw new Error("Brakuje wersji zadania. Odśwież dane.");
        }

        await deleteHouseholdTask(householdId, taskId, expectedVersion);

        delete versionsRef.current.tasks[taskId];

        const action: AppAction = {
          type: "deleteTask",
          taskId,
        };
        const nextState = appReducer(stateRef.current, action);
        const settingsResult = await updateHouseholdSettings(
          householdId,
          versionsRef.current.household,
          nextState.home,
          nextState.excludedLibraryTaskIds ?? [],
        );
        versionsRef.current.household = readVersion(settingsResult.row_version);
        stateRef.current = nextState;
        dispatch(action);

        // Usunięcie zadania bibliotecznego może również
        // zmienić excluded_library_task_ids w gospodarstwie.
        await refreshCloudState();
      } catch (error) {
        await handleWriteError(error);
      }
    },
    [householdId, commitAction, refreshCloudState, handleWriteError],
  );

  // Ulubione produkty – dane indywidualne użytkownika.
  const toggleFavorite = useCallback(
    async (productId: string) => {
      if (!userId) return;

      const current = stateRef.current.favoriteProductIds;

      const next = current.includes(productId)
        ? current.filter((id) => id !== productId)
        : [...current, productId];

      try {
        const { error } = await supabase
          .from("profiles")
          .update({ favorite_product_ids: next })
          .eq("id", userId);

        if (error) throw error;

        commitAction({
          type: "toggleFavorite",
          productId,
        });
      } catch (error) {
        await handleWriteError(error);
      }
    },
    [userId, commitAction, handleWriteError],
  );

  // Zapisane porady – dane indywidualne użytkownika.
  const toggleSavedTip = useCallback(
    async (tipId: string) => {
      if (!userId) return;

      const current = stateRef.current.savedTipIds;

      const next = current.includes(tipId)
        ? current.filter((id) => id !== tipId)
        : [...current, tipId];

      try {
        const { error } = await supabase
          .from("profiles")
          .update({ saved_tip_ids: next })
          .eq("id", userId);

        if (error) throw error;

        commitAction({
          type: "toggleSavedTip",
          tipId,
        });
      } catch (error) {
        await handleWriteError(error);
      }
    },
    [userId, commitAction, handleWriteError],
  );

  const addShoppingItem = useCallback(
    async (name: string, productId: string | null) => {
      if (!householdId) return;

      const item: ShoppingItem = {
        id: createId(),
        name,
        productId,
        bought: false,
      };

      try {
        const result = await saveShoppingItem(householdId, item, null);

        versionsRef.current.shoppingItems[item.id] = readVersion(
          result.row_version,
        );

        commitAction({
          type: "addShoppingItem",
          item,
        });
      } catch (error) {
        await handleWriteError(error);
      }
    },
    [householdId, commitAction, handleWriteError],
  );

  const toggleShoppingItem = useCallback(
    async (itemId: string) => {
      if (!householdId) return;

      try {
        const item = stateRef.current.shoppingItems.find(
          (entry) => entry.id === itemId,
        );

        if (!item) return;

        const expectedVersion = versionsRef.current.shoppingItems[itemId];

        if (expectedVersion === undefined) {
          throw new Error("Brakuje wersji produktu na liście zakupów.");
        }

        const updatedItem: ShoppingItem = {
          ...item,
          bought: !item.bought,
        };

        const result = await saveShoppingItem(
          householdId,
          updatedItem,
          expectedVersion,
        );

        versionsRef.current.shoppingItems[itemId] = readVersion(
          result.row_version,
        );

        commitAction({
          type: "toggleShoppingItem",
          itemId,
        });
      } catch (error) {
        await handleWriteError(error);
      }
    },
    [householdId, commitAction, handleWriteError],
  );

  const removeShoppingItem = useCallback(
    async (itemId: string) => {
      if (!householdId) return;

      try {
        const expectedVersion = versionsRef.current.shoppingItems[itemId];

        if (expectedVersion === undefined) {
          throw new Error("Brakuje wersji produktu na liście zakupów.");
        }

        await deleteShoppingItem(householdId, itemId, expectedVersion);

        delete versionsRef.current.shoppingItems[itemId];

        commitAction({
          type: "removeShoppingItem",
          itemId,
        });
      } catch (error) {
        await handleWriteError(error);
      }
    },
    [householdId, commitAction, handleWriteError],
  );

  const clearBoughtShoppingItems = useCallback(async () => {
    if (!householdId) return;

    try {
      await clearBoughtShoppingItemsRpc(householdId);

      // Usuwamy lokalnie wersje kupionych pozycji.
      const boughtIds = stateRef.current.shoppingItems
        .filter((item) => item.bought)
        .map((item) => item.id);

      boughtIds.forEach((id) => {
        delete versionsRef.current.shoppingItems[id];
      });

      commitAction({
        type: "clearBoughtShoppingItems",
      });

      await refreshCloudState();
    } catch (error) {
      await handleWriteError(error);
    }
  }, [householdId, commitAction, refreshCloudState, handleWriteError]);

  // Zmiany profilu są indywidualne, nie współdzielone.
  const updateProfile = useCallback(
    async (patch: Partial<Profile>) => {
      if (!userId) return;

      const action: AppAction = {
        type: "updateProfile",
        patch,
      };

      const nextState = appReducer(stateRef.current, action);

      const update: {
        display_name?: string;
        notifications?: Profile["notifications"];
      } = {};

      if (patch.name !== undefined) {
        update.display_name = nextState.profile.name;
      }

      if (patch.notifications !== undefined) {
        update.notifications = nextState.profile.notifications;
      }

      if (Object.keys(update).length === 0) return;

      try {
        const { error } = await supabase
          .from("profiles")
          .update(update)
          .eq("id", userId);

        if (error) throw error;

        stateRef.current = nextState;
        dispatch(action);
      } catch (error) {
        await handleWriteError(error);
      }
    },
    [userId, handleWriteError],
  );

  // Ustawienia gospodarstwa są wspólne dla domowników.
  const updateHome = useCallback(
    async (patch: Partial<HomeProfile>) => {
      if (!householdId) return;

      const action: AppAction = {
        type: "updateHome",
        patch,
      };

      try {
        const nextState = appReducer(stateRef.current, action);
        const expectedVersion = versionsRef.current.household;

        const result = await updateHouseholdSettings(
          householdId,
          expectedVersion,
          nextState.home,
          nextState.excludedLibraryTaskIds ?? [],
        );

        versionsRef.current.household = readVersion(result.row_version);

        stateRef.current = nextState;
        dispatch(action);
      } catch (error) {
        await handleWriteError(error);
      }
    },
    [householdId, handleWriteError],
  );

  // Zatwierdzenie planu w jednej transakcji SQL.
  const acceptPlan = useCallback(
    async (
      tasks: CleaningTask[],
      home: HomeProfile,
      excludedLibraryTaskIds?: string[],
    ): Promise<boolean> => {
      if (!householdId) return false;

      const action: AppAction = {
        type: "acceptPlan",
        tasks,
        home,
        excludedLibraryTaskIds:
          excludedLibraryTaskIds ??
          stateRef.current.excludedLibraryTaskIds ??
          [],
      };

      try {
        const nextState = appReducer(stateRef.current, action);
        const expectedVersion = versionsRef.current.household;

        await applyHouseholdPlan(
          householdId,
          expectedVersion,
          nextState.home,
          nextState.excludedLibraryTaskIds ?? [],
          nextState.tasks,
        );

        await refreshCloudState();

        return true;
      } catch (error) {
        await handleWriteError(error);
        return false;
      }
    },
    [householdId, refreshCloudState, handleWriteError],
  );

  const resetState = useCallback(() => {
    const emptyState = createEmptyState();

    stateRef.current = emptyState;

    dispatch({
      type: "reset",
      state: emptyState,
    });
  }, []);

  const store = useMemo<AppStore>(
    () => ({
      state,
      loading: householdLoading || !stateReady,
      loadError,
      operationError,
      dismissOperationError,
      retryLoading,
      toggleTaskDone,
      addTask,
      updateTask,
      skipTask,
      postponeTask,
      deleteTask,
      toggleFavorite,
      toggleSavedTip,
      addShoppingItem,
      toggleShoppingItem,
      removeShoppingItem,
      clearBoughtShoppingItems,
      updateProfile,
      updateHome,
      acceptPlan,
      resetState,
    }),
    [
      state,
      householdLoading,
      stateReady,
      loadError,
      operationError,
      dismissOperationError,
      retryLoading,
      toggleTaskDone,
      addTask,
      updateTask,
      skipTask,
      postponeTask,
      deleteTask,
      toggleFavorite,
      toggleSavedTip,
      addShoppingItem,
      toggleShoppingItem,
      removeShoppingItem,
      clearBoughtShoppingItems,
      updateProfile,
      updateHome,
      acceptPlan,
      resetState,
    ],
  );

  if (householdLoading || !stateReady) {
    return (
      <View style={styles.loadingContainer}>
        {loadError ? (
          <View style={styles.errorContainer}>
            <AppText style={styles.errorTitle}>
              Nie udało się załadować danych
            </AppText>

            <AppText style={styles.errorMessage}>{loadError}</AppText>

            <Pressable
              onPress={retryLoading}
              style={({ pressed }) => [
                styles.retryButton,
                pressed && styles.buttonPressed,
              ]}
            >
              <AppText style={styles.retryButtonText}>Spróbuj ponownie</AppText>
            </Pressable>
          </View>
        ) : (
          <AppText style={styles.loadingText}>Ładowanie EcoMeans...</AppText>
        )}
      </View>
    );
  }

  return (
    <AppStoreContext.Provider value={store}>
      {operationError && (
        <View style={styles.errorBanner}>
          <AppText style={styles.errorBannerText}>{operationError}</AppText>

          <Pressable onPress={dismissOperationError} hitSlop={10}>
            <AppText style={styles.dismissText}>Zamknij</AppText>
          </Pressable>
        </View>
      )}

      {children}
    </AppStoreContext.Provider>
  );
}

export function useAppStore(): AppStore {
  const store = useContext(AppStoreContext);

  if (!store) {
    throw new Error("useAppStore must be used inside AppStoreProvider");
  }

  return store;
}

const styles = StyleSheet.create({
  loadingContainer: {
    flex: 1,
    backgroundColor: "#f5e6ce",
    justifyContent: "center",
    alignItems: "center",
    paddingHorizontal: 24,
  },
  errorContainer: {
    width: "100%",
    maxWidth: 400,
    alignItems: "center",
  },
  errorTitle: {
    fontSize: 27,
    color: "#3b742f",
    textAlign: "center",
    marginBottom: 12,
    fontFamily: fontFamilies.bold,
  },
  errorMessage: {
    fontSize: 14,
    color: "#4e4d4d",
    textAlign: "center",
    marginBottom: 24,
    fontFamily: fontFamilies.regular,
  },
  retryButton: {
    width: "100%",
    backgroundColor: "#3b742f",
    borderRadius: 16,
    paddingHorizontal: 24,
    paddingVertical: 16,
    alignItems: "center",
  },
  retryButtonText: {
    color: "#ffffff",
    fontFamily: fontFamilies.bold,
    fontSize: 16,
  },
  buttonPressed: {
    opacity: 0.8,
  },
  loadingText: {
    fontSize: 18,
    color: "#3b742f",
    fontFamily: fontFamilies.medium,
  },
  errorBanner: {
    position: "absolute",
    top: 50,
    left: 16,
    right: 16,
    zIndex: 100,
    elevation: 8,
    backgroundColor: "#fff8eb",
    borderColor: "#c58b45",
    borderWidth: 1,
    borderRadius: 16,
    padding: 16,
    flexDirection: "row",
    alignItems: "flex-start",
    justifyContent: "space-between",
    gap: 12,
  },
  errorBannerText: {
    flex: 1,
    fontSize: 14,
    color: "#4e4d4d",
    fontFamily: fontFamilies.regular,
  },
  dismissText: {
    color: "#3b742f",
    fontFamily: fontFamilies.bold,
  },
});
