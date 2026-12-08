import type {
  AppState,
  CleaningTask,
  HistoryEntry,
  HomeProfile,
  Profile,
  ShoppingItem,
  TaskUserOverrideField,
} from "@/types";
import { addDays } from "@/lib/dates";
import { nextScheduledDate } from "@/lib/schedule";
import { nextDueAfterDone } from "@/lib/tasks";

export type AppAction =
  | { type: "toggleTaskDone"; taskId: string; today: string; historyId: string }
  | { type: "addTask"; task: CleaningTask }
  | { type: "updateTask"; taskId: string; patch: Partial<CleaningTask> }
  | { type: "skipTask"; taskId: string; today: string }
  | { type: "postponeTask"; taskId: string; today: string }
  | { type: "deleteTask"; taskId: string }
  | { type: "toggleFavorite"; productId: string }
  | { type: "toggleSavedTip"; tipId: string }
  | { type: "addShoppingItem"; item: ShoppingItem }
  | { type: "toggleShoppingItem"; itemId: string }
  | { type: "removeShoppingItem"; itemId: string }
  | { type: "clearBoughtShoppingItems" }
  | { type: "updateProfile"; patch: Partial<Profile> }
  | { type: "updateHome"; patch: Partial<HomeProfile> }
  | {
      type: "acceptPlan";
      tasks: CleaningTask[];
      home: HomeProfile;
      excludedLibraryTaskIds: string[];
    }
  | { type: "reset"; state: AppState };

function toggleInList(list: string[], id: string): string[] {
  return list.includes(id) ? list.filter((item) => item !== id) : [...list, id];
}

function toggleTaskDone(
  state: AppState,
  action: Extract<AppAction, { type: "toggleTaskDone" }>,
): AppState {
  const task = state.tasks.find((item) => item.id === action.taskId);
  if (!task) return state;

  if (task.lastDoneDate === action.today) {
    const entryIndex = state.history.findIndex(
      (entry) => entry.taskId === task.id && entry.doneDate === action.today,
    );
    return {
      ...state,
      tasks: state.tasks.map((item) =>
        item.id === task.id
          ? {
              ...item,
              lastDoneDate: null,
              dueDate: item.previousDueDate ?? action.today,
              previousDueDate: null,
            }
          : item,
      ),
      history: state.history.filter((_, index) => index !== entryIndex),
    };
  }

  const entry: HistoryEntry = {
    id: action.historyId,
    taskId: task.id,
    title: task.title,
    roomId: task.roomId,
    doneDate: action.today,
    doneAt: Date.now(),
  };

  return {
    ...state,
    tasks: state.tasks.map((item) =>
      item.id === task.id
        ? {
            ...item,
            lastDoneDate: action.today,
            previousDueDate: item.dueDate,
            dueDate:
              item.frequency === "custom" && item.customRule
                ? nextDueAfterDone(
                    item.frequency,
                    item.customDays,
                    action.today,
                    item.customRule,
                    item.dueDate,
                  )
                : nextScheduledDate(
                    action.today,
                    item.frequency,
                    item.customDays,
                    state.home,
                    undefined,
                    item.dueDate,
                  ),
          }
        : item,
    ),
    history: [entry, ...state.history],
  };
}

export function appReducer(state: AppState, action: AppAction): AppState {
  switch (action.type) {
    case "toggleTaskDone":
      return toggleTaskDone(state, action);
    case "addTask": {
      const taskClasses = action.task.taskClass
        ? {
            ...(state.home.taskClasses ?? {}),
            [action.task.id]: action.task.taskClass,
          }
        : state.home.taskClasses;
      return {
        ...state,
        tasks: [...state.tasks, action.task],
        home: { ...state.home, taskClasses },
      };
    }
    case "updateTask": {
      const updatedTask = state.tasks.find((task) => task.id === action.taskId);
      const taskClass = action.patch.taskClass ?? updatedTask?.taskClass;
      const taskClasses = { ...(state.home.taskClasses ?? {}) };
      if (taskClass) taskClasses[action.taskId] = taskClass;
      const overrideFields = new Set(
        state.home.taskOverrides?.[action.taskId] ?? [],
      );
      const trackedFields: TaskUserOverrideField[] = [
        "title",
        "roomId",
        "frequency",
        "customDays",
        "customRule",
        "dueDate",
        "minutes",
        "enabled",
        "scheduleNote",
        "taskClass",
      ];
      for (const field of trackedFields) {
        if (field in action.patch) overrideFields.add(field);
      }
      const taskOverrides = {
        ...(state.home.taskOverrides ?? {}),
        [action.taskId]: [...overrideFields],
      };
      return {
        ...state,
        tasks: state.tasks.map((task) =>
          task.id === action.taskId
            ? { ...task, ...action.patch, id: task.id }
            : task,
        ),
        home: { ...state.home, taskClasses, taskOverrides },
      };
    }
    case "skipTask":
      return {
        ...state,
        tasks: state.tasks.map((task) => {
          if (task.id !== action.taskId) return task;
          const base =
            task.dueDate > action.today ? task.dueDate : action.today;
          return {
            ...task,
            dueDate:
              task.frequency === "custom" && task.customRule
                ? nextDueAfterDone(
                    task.frequency,
                    task.customDays,
                    base,
                    task.customRule,
                    task.dueDate,
                  )
                : nextScheduledDate(
                    base,
                    task.frequency,
                    task.customDays,
                    state.home,
                    undefined,
                    task.dueDate,
                  ),
            previousDueDate: null,
          };
        }),
      };
    case "postponeTask":
      return {
        ...state,
        tasks: state.tasks.map((task) =>
          task.id === action.taskId
            ? {
                ...task,
                dueDate: addDays(action.today, 1),
                previousDueDate: null,
              }
            : task,
        ),
      };
    case "deleteTask": {
      const taskToDelete = state.tasks.find(
        (task) => task.id === action.taskId,
      );

      const excludedLibraryTaskIds = taskToDelete?.libraryId
        ? Array.from(
            new Set([
              ...(state.excludedLibraryTaskIds ?? []),
              taskToDelete.libraryId,
            ]),
          )
        : (state.excludedLibraryTaskIds ?? []);

      return {
        ...state,
        tasks: state.tasks.filter((task) => task.id !== action.taskId),
        excludedLibraryTaskIds,
        home: {
          ...state.home,
          taskClasses: Object.fromEntries(
            Object.entries(state.home.taskClasses ?? {}).filter(
              ([id]) => id !== action.taskId,
            ),
          ),
          taskOverrides: Object.fromEntries(
            Object.entries(state.home.taskOverrides ?? {}).filter(
              ([id]) => id !== action.taskId,
            ),
          ),
        },
      };
    }
    case "toggleFavorite":
      return {
        ...state,
        favoriteProductIds: toggleInList(
          state.favoriteProductIds,
          action.productId,
        ),
      };
    case "toggleSavedTip":
      return {
        ...state,
        savedTipIds: toggleInList(state.savedTipIds, action.tipId),
      };
    case "addShoppingItem":
      return { ...state, shoppingItems: [action.item, ...state.shoppingItems] };
    case "toggleShoppingItem":
      return {
        ...state,
        shoppingItems: state.shoppingItems.map((item) =>
          item.id === action.itemId ? { ...item, bought: !item.bought } : item,
        ),
      };
    case "removeShoppingItem":
      return {
        ...state,
        shoppingItems: state.shoppingItems.filter(
          (item) => item.id !== action.itemId,
        ),
      };
    case "clearBoughtShoppingItems":
      return {
        ...state,
        shoppingItems: state.shoppingItems.filter((item) => !item.bought),
      };
    case "updateProfile":
      return { ...state, profile: { ...state.profile, ...action.patch } };
    case "updateHome":
      return { ...state, home: { ...state.home, ...action.patch } };
    case "acceptPlan": {
      const excludedIds = new Set(action.excludedLibraryTaskIds);

      const existingTasksById = new Map(
        state.tasks.map((task) => [task.id, task]),
      );

      const existingLibraryTasks = new Map(
        state.tasks
          .filter((task) => task.libraryId)
          .map((task) => [task.libraryId!, task]),
      );

      const plannedTasks = action.tasks
        .filter((task) => !task.libraryId || !excludedIds.has(task.libraryId))
        .map((task) => {
          const existingTask = task.libraryId
            ? existingLibraryTasks.get(task.libraryId)
            : existingTasksById.get(task.id);

          if (!existingTask) return task;

          return {
            ...existingTask,
            ...task,
            id: existingTask.id,
            lastDoneDate: existingTask.lastDoneDate,
            previousDueDate: existingTask.previousDueDate,
          };
        });

      const userTasks = state.tasks.filter((task) => task.source === "user");
      const nextTasks = [...userTasks, ...plannedTasks];
      const nextTaskIds = new Set(nextTasks.map((task) => task.id));
      const taskClasses = Object.fromEntries(
        Object.entries(state.home.taskClasses ?? {}).filter(([id]) =>
          nextTaskIds.has(id),
        ),
      );
      for (const task of nextTasks) {
        if (task.taskClass) taskClasses[task.id] = task.taskClass;
      }
      const taskOverrides: NonNullable<HomeProfile["taskOverrides"]> = {};
      for (const taskId of nextTaskIds) {
        const fields = new Set([
          ...(state.home.taskOverrides?.[taskId] ?? []),
          ...(action.home.taskOverrides?.[taskId] ?? []),
        ]);
        if (fields.size > 0) taskOverrides[taskId] = [...fields];
      }

      return {
        ...state,
        tasks: nextTasks,
        excludedLibraryTaskIds: action.excludedLibraryTaskIds,
        home: {
          ...action.home,
          onboardingComplete: true,
          taskClasses,
          taskOverrides,
        },
      };
    }
    case "reset":
      return action.state;
  }
}
