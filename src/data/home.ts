import type {
  ApplianceId,
  CleaningScheduleMode,
  CleaningNeed,
  DayPart,
  HomeProfile,
  HouseholdSize,
  PetType,
  ScheduleStyle,
  TimeBudget,
} from "@/types";

export interface LabeledOption<T extends string> {
  id: T;
  label: string;
  detail?: string;
}

export const HOUSEHOLD_OPTIONS: LabeledOption<HouseholdSize>[] = [
  { id: "alone", label: "Mieszkam sam/sama" },
  { id: "one-other", label: "Mieszkam z jedną osobą" },
  { id: "several", label: "Mieszkam z kilkoma osobami" },
];

export const PET_OPTIONS: LabeledOption<PetType>[] = [
  { id: "cat", label: "Kot" },
  { id: "dog", label: "Pies" },
];

export const SPECIAL_NEED_OPTIONS: LabeledOption<CleaningNeed>[] = [
  {
    id: "remoteWork",
    label: "Praca zdalna",
    detail: "Trochę częstsze ścieranie kurzu...",
  },
  {
    id: "frequentCooking",
    label: "Częste gotowanie",
    detail: "Skoro często gotujesz, to równie często musisz sprzątać!",
  },
  {
    id: "dustSensitivity",
    label: "Wrażliwość na kurz",
    detail: "Kurz nie lubi Ciebie, Ty nie lubisz kurzu – proste.",
  },
];

export const TIME_BUDGET_OPTIONS: LabeledOption<TimeBudget>[] = [
  {
    id: "m10",
    label: "Codziennie, ale krótko",
    detail: "Orientacyjnie 15–30 minut dziennie.",
  },
  {
    id: "few-days",
    label: "Kilka razy w tygodniu",
    detail: "Orientacyjnie 45–65 minut na sesję.",
  },
  {
    id: "one-day",
    label: "Kilka godzin w jeden dzień",
    detail: "Jedna sesja w wybranym dniu, bez sztywnego limitu.",
  },
];

export const CLEANING_SCHEDULE_OPTIONS: LabeledOption<CleaningScheduleMode>[] = [
  {
    id: "daily",
    label: "Codziennie, ale krótko",
    detail: "Lubisz trzymać rękę na pulsie? Sprzątaj codziennie i nie pozwól, żeby bałagan przejął dowodzenie.",
  },
  {
    id: "three-days",
    label: "Kilka razy w tygodniu",
    detail: "Złap rytm i trzymaj się planu!",
  },
  {
    id: "weekly",
    label: "Kilka godzin w jeden dzień",
    detail: "Wolisz załatwić temat raz, a konkretnie? Jeden dzień, kilka godzin i masz święty spokój. Przynajmniej do następnego tygodnia...",
  },
];

export const DAY_PART_OPTIONS: LabeledOption<DayPart>[] = [
  { id: "morning", label: "Poranki" },
  { id: "afternoon", label: "Popołudnia" },
  { id: "evening", label: "Wieczory" },
];

export const STYLE_OPTIONS: LabeledOption<ScheduleStyle>[] = [
  {
    id: "rooms",
    label: "Pomieszczeniami",
    detail: "Np. we wtorek kuchnia, w środę łazienka",
  },
  {
    id: "tasks",
    label: "Według rodzaju czynności",
    detail: "Np. jednego dnia mycie zlewów w kuchni i łazience",
  },
  {
    id: "auto",
    label: "Bez preferencji",
    detail: "Ułóż plan tak, jak będzie najwygodniej",
  },
];

export const APPLIANCE_OPTIONS: LabeledOption<ApplianceId>[] = [
  { id: "washer", label: "Pralka" },
  { id: "dishwasher", label: "Zmywarka" },
  { id: "oven", label: "Piekarnik" },
  { id: "fridge", label: "Lodówka" },
  { id: "hood", label: "Okap" },
  { id: "coffee", label: "Ekspres do kawy" },
  { id: "vacuum", label: "Odkurzacz" },
  { id: "aircon", label: "Klimatyzacja" },
];

export function emptyHome(): HomeProfile {
  return {
    household: null,
    smallChildren: null,
    pets: [],
    specialNeeds: [],
    places: [],
    appliances: [],
    timeBudget: null,
    scheduleMode: null,
    weekdays: false,
    weekends: false,
    cleaningDays: [],
    dayParts: [],
    style: null,
    onboardingComplete: false,
    customRooms: [],
    customAppliances: [],
    taskClasses: {},
  };
}

export function householdLabel(id: HouseholdSize | null): string {
  return (
    HOUSEHOLD_OPTIONS.find((option) => option.id === id)?.label ??
    "Dom jeszcze nieopisany"
  );
}

export function timeBudgetLabel(id: TimeBudget | null): string {
  if (id === "m20" || id === "flexible") {
    return TIME_BUDGET_OPTIONS[0].label;
  }
  return (
    TIME_BUDGET_OPTIONS.find((option) => option.id === id)?.label ??
    "Sposób sprzątania do ustalenia"
  );
}

export function dayPartsLabel(parts: DayPart[]): string {
  if (parts.length === 0) return "Pora dnia dowolna";
  const labels = DAY_PART_OPTIONS.filter((option) =>
    parts.includes(option.id),
  ).map((option) => option.label.toLowerCase());
  return labels.join(", ");
}

export function hasPets(home: HomeProfile): boolean {
  return home.pets.length > 0;
}

export function busyHome(home: HomeProfile): boolean {
  return (
    home.household === "several" ||
    home.household === "family" ||
    home.smallChildren === true
  );
}
