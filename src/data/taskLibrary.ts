import type {
  ApplianceId,
  CustomFrequencyRule,
  Frequency,
  HomeProfile,
  RoomId,
  TaskClass,
  TaskGenerationInfo,
} from "@/types";
import { busyHome, hasPets } from "@/data/home";
import { hasPlace } from "@/data/rooms";

export interface LibraryTask {
  id: string;
  title: string;
  roomId: RoomId;
  frequency: Frequency;
  customDays: number | null;
  customRule?: CustomFrequencyRule | null;
  minutes: number;
  taskClass: TaskClass;
  priority: number;
  scheduleNote: string | null;
  inclusionReason: (home: HomeProfile) => string;
  include: (home: HomeProfile) => boolean;
  tune?: (
    home: HomeProfile,
  ) => Partial<
    Pick<
      LibraryTask,
      | "title"
      | "roomId"
      | "frequency"
      | "customDays"
      | "customRule"
      | "minutes"
      | "priority"
      | "scheduleNote"
    >
  > & { appliedRules?: string[] };
}

function task(
  id: string,
  title: string,
  roomId: RoomId,
  frequency: Frequency,
  customDays: number | null,
  minutes: number,
  priority: number,
  include: (home: HomeProfile) => boolean,
  scheduleNote: string | null = null,
  tune?: LibraryTask["tune"],
): LibraryTask {
  return {
    id,
    title,
    roomId,
    frequency,
    customDays,
    customRule: null,
    minutes,
    taskClass: "regular",
    priority,
    scheduleNote,
    inclusionReason: () =>
      "Czynność spełnia warunki katalogowe na podstawie odpowiedzi z ankiety.",
    include,
    tune,
  };
}

function periodicTask(
  ...args: Parameters<typeof task>
): LibraryTask {
  return { ...task(...args), taskClass: "periodic" };
}

function hasAppliance(home: HomeProfile, id: ApplianceId): boolean {
  return home.appliances.includes(id);
}

function serviceRoom(home: HomeProfile): RoomId {
  if (hasPlace(home.places, "utility")) return "utility";
  if (hasPlace(home.places, "bathroom")) return "bathroom";
  return "other";
}

function vacuumRoom(home: HomeProfile): RoomId {
  if (hasPlace(home.places, "living")) return "living";
  if (hasPlace(home.places, "hallway")) return "hallway";
  if (hasPlace(home.places, "bedroom")) return "bedroom";
  if (hasPlace(home.places, "kids")) return "kids";
  return "other";
}

function petBeddingTitle(home: HomeProfile): string {
  if (home.pets.length > 1) return "Umyć legowiska zwierząt";
  if (home.pets[0] === "cat") return "Umyć legowisko kota";
  return "Umyć legowisko psa";
}

const livingSpaces = (home: HomeProfile) =>
  hasPlace(home.places, "living") ||
  hasPlace(home.places, "bedroom") ||
  hasPlace(home.places, "hallway") ||
  hasPlace(home.places, "kids");

const hasCatalogPlace = (home: HomeProfile) =>
  home.places.some((place) => !place.startsWith("custom:") && place !== "other");

// Częstotliwości są wartościami katalogowymi, a nie uniwersalnymi zaleceniami.
export const TASK_LIBRARY: LibraryTask[] = [
  task("k-blaty", "Mycie blatów", "kitchen", "daily", null, 5, 1, (home) =>
    hasPlace(home.places, "kitchen"),
  ),
  task(
    "k-zlew",
    "Czyszczenie zlewu",
    "kitchen",
    "custom",
    3,
    5,
    4,
    (home) => hasPlace(home.places, "kitchen"),
    "Kilka razy w tygodniu",
    (home) => {
      const appliedRules: string[] = [];
      if (home.specialNeeds.includes("frequentCooking")) {
        appliedRules.push("Częste gotowanie zwiększa częstotliwość czyszczenia zlewu.");
      }
      if (busyHome(home)) {
        appliedRules.push("Większa liczba domowników zwiększa częstotliwość czyszczenia zlewu.");
      }
      return appliedRules.length > 0
        ? {
            customDays: 2,
            scheduleNote: "Co 2 dni – częste gotowanie lub większa liczba domowników",
            appliedRules,
          }
        : {};
    },
  ),
  periodicTask(
    "k-piekarnik",
    "Czyszczenie piekarnika",
    "kitchen",
    "quarterly",
    null,
    40,
    30,
    (home) => hasAppliance(home, "oven"),
    "Okresowo, zależnie od używania",
  ),
  periodicTask(
    "k-lodowka",
    "Czyszczenie lodówki",
    "kitchen",
    "monthly",
    null,
    30,
    20,
    (home) => hasAppliance(home, "fridge"),
    "Raz w miesiącu",
  ),
  periodicTask(
    "k-okap",
    "Czyszczenie okapu",
    "kitchen",
    "quarterly",
    null,
    20,
    24,
    (home) => hasAppliance(home, "hood"),
    "Co 1–3 miesiące",
    (home) =>
      home.specialNeeds.includes("frequentCooking")
        ? {
            frequency: "custom",
            customDays: 30,
            scheduleNote: "Co miesiąc przy częstym gotowaniu",
            appliedRules: ["Częste gotowanie zwiększa częstotliwość czyszczenia okapu."],
          }
        : {},
  ),
  task(
    "b-umywalka",
    "Mycie umywalki",
    "bathroom",
    "custom",
    3,
    5,
    3,
    (home) => hasPlace(home.places, "bathroom"),
    "Kilka razy w tygodniu",
    (home) =>
      home.smallChildren || home.household === "family"
        ? {
            customDays: 2,
            appliedRules: ["Dzieci w gospodarstwie zwiększają częstotliwość mycia umywalki."],
          }
        : {},
  ),
  task(
    "b-toaleta",
    "Czyszczenie toalety",
    "bathroom",
    "custom",
    3,
    10,
    2,
    (home) =>
      hasPlace(home.places, "bathroom") || hasPlace(home.places, "toilet"),
    "Kilka razy w tygodniu",
    (home) => ({
      roomId: hasPlace(home.places, "bathroom") ? "bathroom" : "toilet",
      customDays: home.smallChildren || home.household === "family" ? 2 : 3,
      appliedRules:
        home.smallChildren || home.household === "family"
          ? ["Dzieci w gospodarstwie zwiększają częstotliwość czyszczenia toalety."]
          : [],
    }),
  ),
  task(
    "b-kabina",
    "Mycie kabiny prysznicowej",
    "bathroom",
    "weekly",
    null,
    20,
    8,
    (home) => hasPlace(home.places, "bathroom"),
    "Raz w tygodniu",
  ),
  periodicTask(
    "b-odplywy",
    "Czyszczenie odpływów",
    "bathroom",
    "monthly",
    null,
    15,
    18,
    (home) =>
      hasPlace(home.places, "bathroom") || hasPlace(home.places, "toilet"),
    "Raz w miesiącu",
    (home) => ({
      roomId: hasPlace(home.places, "bathroom") ? "bathroom" : "toilet",
    }),
  ),
  periodicTask(
    "a-pralka",
    "Czyszczenie pralki",
    "other",
    "quarterly",
    null,
    20,
    26,
    (home) => hasAppliance(home, "washer"),
    "Np. co 3 miesiące",
    (home) => ({
      roomId: serviceRoom(home),
    }),
  ),
  periodicTask(
    "a-zmywarka",
    "Czyszczenie zmywarki",
    "kitchen",
    "quarterly",
    null,
    15,
    25,
    (home) => hasAppliance(home, "dishwasher"),
    "Np. co 1–3 miesiące",
  ),
  periodicTask(
    "a-filtr",
    "Czyszczenie filtra zmywarki",
    "kitchen",
    "monthly",
    null,
    5,
    16,
    (home) => hasAppliance(home, "dishwasher"),
    "Np. raz w miesiącu",
  ),
  periodicTask(
    "a-ekspres",
    "Czyszczenie ekspresu",
    "kitchen",
    "monthly",
    null,
    15,
    21,
    (home) => hasAppliance(home, "coffee"),
    "Według instrukcji i komunikatów urządzenia",
  ),
  periodicTask(
    "a-odkurzacz",
    "Czyszczenie odkurzacza",
    "other",
    "monthly",
    null,
    10,
    19,
    (home) => hasAppliance(home, "vacuum"),
    "Zależnie od rodzaju i intensywności użytkowania",
    (home) =>
      hasPets(home)
        ? {
            roomId: serviceRoom(home),
            frequency: "custom",
            customDays: 14,
            scheduleNote: "Co 2 tygodnie przy zwierzętach",
            appliedRules: ["Zwierzęta zwiększają częstotliwość czyszczenia odkurzacza."],
          }
        : { roomId: serviceRoom(home) },
  ),
  periodicTask(
    "a-klima",
    "Czyszczenie klimatyzacji",
    "other",
    "quarterly",
    null,
    30,
    35,
    (home) => hasAppliance(home, "aircon"),
    "Okresowo, według instrukcji urządzenia",
  ),
  task(
    "o-odkurzanie",
    "Odkurzanie całego domu",
    "other",
    "custom",
    3,
    20,
    5,
    hasCatalogPlace,
    "1–3 razy w tygodniu",
    (home) => ({
      customDays:
        hasPets(home) ||
        home.specialNeeds.includes("dustSensitivity") ||
        home.smallChildren ||
        home.household === "several" ||
        home.household === "family"
          ? 2
          : 3,
      scheduleNote:
        hasPets(home) || home.specialNeeds.includes("dustSensitivity")
          ? "Co 2 dni przy zwierzętach lub wrażliwości na kurz"
          : home.smallChildren ||
              home.household === "several" ||
              home.household === "family"
            ? "Co 2 dni przy większej liczbie domowników"
            : "Co 3 dni",
      appliedRules: [
        ...(hasPets(home) ? ["Zwierzęta zwiększają częstotliwość odkurzania."] : []),
        ...(home.specialNeeds.includes("dustSensitivity")
          ? ["Wrażliwość na kurz zwiększa częstotliwość odkurzania."]
          : []),
        ...(home.smallChildren ? ["Dzieci w gospodarstwie zwiększają częstotliwość odkurzania."] : []),
        ...(home.household === "several" || home.household === "family"
          ? ["Większa liczba domowników zwiększa częstotliwość odkurzania."]
          : []),
      ],
    }),
  ),
  task(
    "o-podlogi",
    "Mycie podłóg w całym domu",
    "other",
    "weekly",
    null,
    25,
    9,
    hasCatalogPlace,
    "Raz w tygodniu",
  ),
  task(
    "o-kurz",
    "Ścieranie kurzu",
    "living",
    "weekly",
    null,
    15,
    7,
    (home) => livingSpaces(home),
    "Raz w tygodniu",
    (home) => {
      const base = { roomId: vacuumRoom(home), minutes: 15 };
      const appliedRules: string[] = [];
      let frequency: Frequency = "weekly";
      let customDays: number | null = null;
      let customRule: CustomFrequencyRule | null = null;
      let scheduleNote: string | null = "Raz w tygodniu";

      if (home.specialNeeds.includes("dustSensitivity")) {
        frequency = "custom";
        customRule = { unit: "weeks", interval: 1, weekdays: [1, 4] };
        scheduleNote = "Dwa razy w tygodniu przy wrażliwości na kurz";
        appliedRules.push("Wrażliwość na kurz zwiększa częstotliwość ścierania kurzu.");
      }
      if (home.specialNeeds.includes("remoteWork")) {
        appliedRules.push("Praca zdalna zwiększa częstotliwość ścierania kurzu.");
        if (!home.specialNeeds.includes("dustSensitivity")) {
          frequency = "custom";
          customDays = 6;
          scheduleNote = "Co 6 dni przy pracy zdalnej";
        }
      }

      return {
        ...base,
        frequency,
        customDays,
        customRule,
        scheduleNote,
        appliedRules,
      };
    },
  ),
  periodicTask(
    "o-okna",
    "Mycie okien",
    "other",
    "quarterly",
    null,
    60,
    40,
    hasCatalogPlace,
    "Sezonowo lub według potrzeb",
  ),
  periodicTask(
    "o-zaslony",
    "Pranie zasłon i firan",
    "bedroom",
    "quarterly",
    null,
    30,
    42,
    (home) =>
      hasPlace(home.places, "bedroom") || hasPlace(home.places, "living"),
    "Okresowo",
    (home) => ({
      roomId: hasPlace(home.places, "bedroom") ? "bedroom" : "living",
    }),
  ),
  task(
    "o-posciel",
    "Zmiana pościeli",
    "bedroom",
    "weekly",
    null,
    15,
    10,
    (home) => hasPlace(home.places, "bedroom"),
    "Raz w tygodniu",
  ),
  task(
    "o-kids",
    "Porządki w pokoju dziecięcym",
    "kids",
    "weekly",
    null,
    15,
    11,
    (home) => hasPlace(home.places, "kids"),
    "Raz w tygodniu",
  ),
  periodicTask(
    "o-balkon",
    "Zamiatanie balkonu lub tarasu",
    "balcony",
    "monthly",
    null,
    15,
    17,
    (home) => hasPlace(home.places, "balcony"),
    "Co miesiąc",
  ),
  task(
    "o-legowisko",
    "Umyć legowisko zwierzęcia",
    "other",
    "weekly",
    null,
    10,
    6,
    (home) => hasPets(home),
    "Raz w tygodniu",
    (home) => ({
      title: petBeddingTitle(home),
      roomId: hasPlace(home.places, "living") ? "living" : "other",
    }),
  ),
];

export interface PersonalizedLibraryTask extends LibraryTask {
  generationInfo: TaskGenerationInfo;
}

const ROOM_LABELS: Partial<Record<RoomId, string>> = {
  kitchen: "kuchnia",
  bathroom: "łazienka",
  toilet: "toaleta",
  living: "salon",
  bedroom: "sypialnia",
  hallway: "przedpokój",
  kids: "pokój dziecięcy",
  utility: "pomieszczenie gospodarcze",
  balcony: "balkon lub taras",
};

function reasonForInclusion(item: LibraryTask, home: HomeProfile): string {
  if (item.roomId !== "other" && hasPlace(home.places, item.roomId)) {
    return `Uwzględniono wybrane pomieszczenie: ${ROOM_LABELS[item.roomId] ?? item.roomId}.`;
  }
  return item.inclusionReason(home);
}

export function personalizeLibraryTasks(
  home: HomeProfile,
): PersonalizedLibraryTask[] {
  return TASK_LIBRARY.filter((item) => item.include(home)).map((item) => {
    const tuned = item.tune?.(home) ?? {};
    const { appliedRules = [], ...changes } = tuned;
    const personalized = { ...item, ...changes };
    const baseCustomRule = item.customRule ?? null;
    const personalizedCustomRule = personalized.customRule ?? null;
    const rules = [...new Set(appliedRules)];

    return {
      ...personalized,
      generationInfo: {
        baseFrequency: item.frequency,
        baseCustomDays: item.customDays,
        baseCustomRule,
        personalizedFrequency: personalized.frequency,
        personalizedCustomDays: personalized.customDays,
        personalizedCustomRule,
        appliedRules: rules,
        inclusionReason: reasonForInclusion(item, home),
        taskClass: item.taskClass,
        basePriority: item.priority,
        personalizedPriority: personalized.priority,
      },
    };
  });
}

export function libraryTasksForHome(home: HomeProfile): LibraryTask[] {
  return personalizeLibraryTasks(home).map(({ generationInfo: _info, ...item }) => item);
}
