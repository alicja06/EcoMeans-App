
import type {
  AppState,
  CleaningTask,
  CleaningNeed,
  CleaningScheduleMode,
  CustomAppliance,
  CustomRoom,
  HomeProfile,
  PetType,
  TaskSource,
} from '@/types';
import { createInitialState } from '@/data/initialState';
import { TASK_LIBRARY } from '@/data/taskLibrary';

const STORAGE_KEY_PREFIX = 'ecomeans-household-state-v1';

function validTaskClass(value: unknown): value is 'regular' | 'periodic' {
  return value === 'regular' || value === 'periodic';
}

const TASK_OVERRIDE_FIELDS = new Set([
  'title',
  'roomId',
  'frequency',
  'customDays',
  'customRule',
  'dueDate',
  'minutes',
  'enabled',
  'scheduleNote',
  'taskClass',
]);

function normalizeTaskOverrides(value: unknown): HomeProfile['taskOverrides'] {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {};
  return Object.fromEntries(
    Object.entries(value).flatMap(([id, fields]) => {
      if (!Array.isArray(fields)) return [];
      const validFields = fields.filter(
        (field): field is NonNullable<HomeProfile['taskOverrides']>[string][number] =>
          typeof field === 'string' && TASK_OVERRIDE_FIELDS.has(field),
      );
      return validFields.length > 0 ? [[id, [...new Set(validFields)]]] : [];
    }),
  );
}

function getStorageKey(householdId: string): string {
  return `${STORAGE_KEY_PREFIX}-${householdId}`;
}

function normalizeTask(
  task: Partial<CleaningTask>,
  index: number,
  taskClasses: HomeProfile['taskClasses'],
): CleaningTask | null {
  if (
    !task ||
    typeof task.title !== 'string' ||
    typeof task.roomId !== 'string' ||
    typeof task.dueDate !== 'string'
  ) {
    return null;
  }

  const id = typeof task.id === 'string' ? task.id : `restored-${index}`;
  const source: TaskSource = task.source ?? (id.startsWith('seed-') ? 'plan' : 'user');

  return {
    id,
    roomId: task.roomId,
    title: task.title,
    frequency: task.frequency ?? 'weekly',
    customDays: task.customDays ?? null,
    customRule: task.customRule ?? null,
    dueDate: task.dueDate,
    lastDoneDate: task.lastDoneDate ?? null,
    previousDueDate: task.previousDueDate ?? null,
    minutes: typeof task.minutes === 'number' ? task.minutes : 15,
    enabled: task.enabled ?? true,
    libraryId: task.libraryId ?? null,
    scheduleNote: task.scheduleNote ?? null,
    taskClass: validTaskClass(task.taskClass)
      ? task.taskClass
      : (taskClasses?.[id] ??
        TASK_LIBRARY.find((item) => item.id === task.libraryId)?.taskClass),
    generationInfo: task.generationInfo,
    source,
  };
}

type PersistedHomeProfile = Omit<
  Partial<HomeProfile>,
  'pets' | 'specialNeeds' | 'legacyPetNote' | 'legacySpecialNeedsNote'
> & {
  pets?: unknown;
  specialNeeds?: unknown;
  legacyPetNote?: unknown;
  legacySpecialNeedsNote?: unknown;
};

function isPetType(value: unknown): value is PetType {
  return value === 'cat' || value === 'dog';
}

function isCleaningNeed(value: unknown): value is CleaningNeed {
  return (
    value === 'remoteWork' ||
    value === 'frequentCooking' ||
    value === 'dustSensitivity'
  );
}

function isCleaningScheduleMode(value: unknown): value is CleaningScheduleMode {
  return value === 'daily' || value === 'three-days' || value === 'weekly';
}

function normalizePets(value: unknown): PetType[] {
  if (Array.isArray(value)) {
    return [...new Set(value.filter(isPetType))];
  }
  if (typeof value !== 'string') return [];

  const text = value.toLocaleLowerCase('pl-PL');
  const pets: PetType[] = [];

  if (/\b(kot|kota|kotem|koty|kotów|kotami|cat|cats)\b/u.test(text)) {
    pets.push('cat');
  }

  if (/\b(pies|psa|psie|psem|psy|psów|psami|dog|dogs)\b/u.test(text)) {
    pets.push('dog');
  }

  return pets;
}

function normalizeCustomRooms(value: unknown): CustomRoom[] {
  if (!Array.isArray(value)) return [];

  return value.flatMap((item) => {
    if (!item || typeof item !== 'object') return [];
    const room = item as Partial<CustomRoom>;
    if (
      typeof room.id !== 'string' ||
      !room.id.startsWith('custom:') ||
      typeof room.name !== 'string' ||
      !room.name.trim()
    ) {
      return [];
    }
    return [{ id: room.id as CustomRoom['id'], name: room.name.trim() }];
  });
}

function normalizeCustomAppliances(value: unknown): CustomAppliance[] {
  if (!Array.isArray(value)) return [];

  return value.flatMap((item) => {
    if (!item || typeof item !== 'object') return [];
    const appliance = item as Partial<CustomAppliance>;
    if (
      typeof appliance.id !== 'string' ||
      !appliance.id ||
      typeof appliance.name !== 'string' ||
      !appliance.name.trim()
    ) {
      return [];
    }
    return [{ id: appliance.id, name: appliance.name.trim() }];
  });
}

function legacyPetNote(value: unknown, existingNote: unknown): string | undefined {
  if (typeof existingNote === 'string' && existingNote.trim()) {
    return existingNote.trim();
  }

  if (typeof value !== 'string' || !value.trim()) return undefined;

  const text = value.trim().toLocaleLowerCase('pl-PL');
  if (text === 'nie' || text === 'brak') return undefined;

  const words = text.match(/[a-ząćęłńóśźż]+/giu) ?? [];
  const knownWords = new Set([
    'kot', 'kota', 'kotem', 'koty', 'kotów', 'kotami', 'cat', 'cats',
    'pies', 'psa', 'psie', 'psem', 'psy', 'psów', 'psami', 'dog', 'dogs',
    'i', 'oraz',
  ]);

  return words.some((word) => !knownWords.has(word)) ? value.trim() : undefined;
}

export function normalizeHomeProfile(
  value: unknown,
  base: HomeProfile,
): HomeProfile {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return base;
  const home = value as PersistedHomeProfile;

  const rawPets = home.pets;
  const rawSpecialNeeds = home.specialNeeds;
  const cleaningDays = Array.isArray(home.cleaningDays)
    ? [...new Set(home.cleaningDays.filter(
        (day) => Number.isInteger(day) && day >= 0 && day <= 6
      ))]
    : [
        ...(home.weekdays ? [1, 2, 3, 4, 5] : []),
        ...(home.weekends ? [0, 6] : []),
      ];
  const scheduleMode = isCleaningScheduleMode(home.scheduleMode)
    ? home.scheduleMode
    : home.timeBudget === 'few-days'
      ? 'three-days'
      : home.timeBudget === 'one-day'
        ? 'weekly'
        : home.timeBudget === 'm10' || home.timeBudget === 'flexible'
          ? 'daily'
          : null;

  return {
    ...base,
    ...home,
    pets: normalizePets(rawPets),
    specialNeeds: Array.isArray(rawSpecialNeeds)
      ? rawSpecialNeeds.filter(isCleaningNeed)
      : [],
    legacyPetNote: legacyPetNote(rawPets, home.legacyPetNote),
    legacySpecialNeedsNote:
      typeof home.legacySpecialNeedsNote === 'string'
        ? home.legacySpecialNeedsNote
        : typeof rawSpecialNeeds === 'string' && rawSpecialNeeds.trim()
          ? rawSpecialNeeds.trim()
          : undefined,
    places: Array.isArray(home.places) ? home.places : [],
    appliances: Array.isArray(home.appliances) ? home.appliances : [],
    customRooms: normalizeCustomRooms(home.customRooms),
    customAppliances: normalizeCustomAppliances(home.customAppliances),
    taskClasses:
      home.taskClasses && typeof home.taskClasses === 'object'
        ? Object.fromEntries(
            Object.entries(home.taskClasses).filter((entry): entry is [string, 'regular' | 'periodic'] =>
              validTaskClass(entry[1]),
            ),
          )
        : {},
    taskOverrides: normalizeTaskOverrides(home.taskOverrides),
    scheduleMode,
    cleaningDays,
    dayParts: Array.isArray(home.dayParts) ? home.dayParts : [],
    weekdays: home.weekdays ?? false,
    weekends: home.weekends ?? false,
    onboardingComplete: home.onboardingComplete ?? false,
  };
}

export function loadState(householdId: string): AppState | null {
  try {
    if (typeof window === 'undefined') return null;
    const raw = window.localStorage.getItem(getStorageKey(householdId));
    if (!raw) return null;

    const parsed = JSON.parse(raw) as Partial<AppState>;

    if (!Array.isArray(parsed.tasks) || !parsed.profile || !Array.isArray(parsed.history)) {
      return null;
    }

    const base = createInitialState();
    const home = normalizeHomeProfile(parsed.home, base.home);

    const tasks = parsed.tasks
      .map((task, index) => normalizeTask(task, index, home.taskClasses))
      .filter((task): task is CleaningTask => task !== null);

    return {
      ...base,
      ...parsed,
      tasks,
      history: parsed.history ?? [],
      favoriteProductIds: parsed.favoriteProductIds ?? [],
      savedTipIds: parsed.savedTipIds ?? [],
      shoppingItems: parsed.shoppingItems ?? [],
      profile: {
        ...base.profile,
        ...parsed.profile,
        notifications: {
          ...base.profile.notifications,
          ...parsed.profile.notifications,
        },
      },
      home,
    };
  } catch {
    return null;
  }
}

export function saveState(householdId: string, state: AppState): void {
  try {
    if (typeof window === 'undefined') return;
    window.localStorage.setItem(
      getStorageKey(householdId),
      JSON.stringify(state)
    );
  } catch {
    // Brak dostępu do pamięci przeglądarki – aplikacja działa dalej.
  }
}
