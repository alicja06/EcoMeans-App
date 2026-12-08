export type RoomId =
  | "kitchen"
  | "bathroom"
  | "toilet"
  | "living"
  | "bedroom"
  | "hallway"
  | "kids"
  | "utility"
  | "balcony"
  | "other"
  | `custom:${string}`;

export interface CustomRoom {
  id: `custom:${string}`;
  name: string;
}

export interface CustomAppliance {
  id: string;
  name: string;
}

export type Frequency =
  | "daily"
  | "weekly"
  | "biweekly"
  | "monthly"
  | "quarterly"
  | "custom";

export type TaskClass = "regular" | "periodic";

export interface TaskGenerationInfo {
  baseFrequency: Frequency;
  baseCustomDays: number | null;
  baseCustomRule?: CustomFrequencyRule | null;
  personalizedFrequency: Frequency;
  personalizedCustomDays: number | null;
  personalizedCustomRule?: CustomFrequencyRule | null;
  appliedRules: string[];
  inclusionReason: string;
  taskClass: TaskClass;
  basePriority: number;
  personalizedPriority: number;
}

export type TaskUserOverrideField =
  | "title"
  | "roomId"
  | "frequency"
  | "customDays"
  | "customRule"
  | "dueDate"
  | "minutes"
  | "enabled"
  | "scheduleNote"
  | "taskClass";

export type CustomFrequencyUnit = "days" | "weeks" | "months";

export type MonthlyFrequencyPattern =
  | {
      type: "dayOfMonth";
      day: number;
    }
  | {
      type: "weekdayOrdinal";
      ordinal: 1 | 2 | 3 | 4 | -1;
      weekday: number;
    };

export type CustomFrequencyRule =
  | {
      unit: "days";
      interval: number;
    }
  | {
      unit: "weeks";
      interval: number;
      weekdays: number[];
    }
  | {
      unit: "months";
      interval: number;
      monthlyPattern: MonthlyFrequencyPattern;
    };

export type HouseholdSize =
  | "alone"
  | "one-other"
  | "several"
  | "partner"
  | "family";

export type PetType = "cat" | "dog";

export type CleaningNeed =
  | "remoteWork"
  | "frequentCooking"
  | "dustSensitivity";

export type TimeBudget = "m10" | "m20" | "few-days" | "one-day" | "flexible";

export type DayPart = "morning" | "afternoon" | "evening";

export type ScheduleStyle =
  | "rooms"
  | "tasks"
  | "auto"
  | "spread"
  | "block"
  | "mix";

export type CleaningScheduleMode = "daily" | "three-days" | "weekly";

export type ApplianceId =
  | "washer"
  | "dishwasher"
  | "oven"
  | "fridge"
  | "hood"
  | "coffee"
  | "vacuum"
  | "aircon";

export type TaskSource = "plan" | "user";

export type ProductCategoryId =
  | "kitchen"
  | "bathroom"
  | "floors"
  | "dishes"
  | "windows"
  | "furniture"
  | "toilet";

export type TipCategoryId =
  | "kitchen"
  | "bathroom"
  | "floors"
  | "whole-home"
  | "eco"
  | "products";

export type SoilLevel = "light" | "medium" | "heavy";

export type WaterHardness = "soft" | "medium" | "hard";

export interface Room {
  id: RoomId;
  name: string;
}

export interface CleaningTask {
  id: string;
  roomId: RoomId;
  title: string;
  frequency: Frequency;
  customDays: number | null;
  customRule?: CustomFrequencyRule | null;
  dueDate: string;
  lastDoneDate: string | null;
  previousDueDate: string | null;
  minutes: number;
  enabled: boolean;
  libraryId: string | null;
  scheduleNote: string | null;
  taskClass?: TaskClass;
  priority?: number;
  generationInfo?: TaskGenerationInfo;
  assignedTo?: string | null;
  source: TaskSource;
}

export interface HomeProfile {
  household: HouseholdSize | null;
  smallChildren: boolean | null;
  pets: PetType[];
  specialNeeds: CleaningNeed[];
  legacyPetNote?: string;
  legacySpecialNeedsNote?: string;
  places: RoomId[];
  appliances: ApplianceId[];
  timeBudget: TimeBudget | null;
  scheduleMode?: CleaningScheduleMode | null;
  weekdays: boolean;
  weekends: boolean;
  cleaningDays?: number[];
  dayParts: DayPart[];
  style: ScheduleStyle | null;
  onboardingComplete: boolean;
  customRooms?: CustomRoom[];
  customAppliances?: CustomAppliance[];
  taskClasses?: Record<string, TaskClass>;
  taskOverrides?: Record<string, TaskUserOverrideField[]>;
}

export interface HistoryEntry {
  id: string;
  taskId: string;
  title: string;
  roomId: RoomId;
  doneDate: string;
  doneAt: number;
  completedBy?: string | null;
}

export interface ShoppingItem {
  id: string;
  name: string;
  productId: string | null;
  bought: boolean;
}

export interface NotificationSettings {
  reminders: boolean;
  dailySummary: boolean;
  newTips: boolean;
}

export interface Profile {
  name: string;
  notifications: NotificationSettings;
}

export interface AppState {
  tasks: CleaningTask[];
  excludedLibraryTaskIds?: string[];
  history: HistoryEntry[];
  favoriteProductIds: string[];
  savedTipIds: string[];
  shoppingItems: ShoppingItem[];
  profile: Profile;
  home: HomeProfile;
}

export interface ProductCategory {
  id: ProductCategoryId;
  name: string;
}

export interface Product {
  id: string;
  name: string;
  categoryId: ProductCategoryId;
  shortUse: string;
  description: string;
  purpose: string;
  usageSteps: string[];
  dosage: string;
  composition: string;
  tips: string[];
  calculatorId?: "floor-concentrate" | "dish-soap" | "floor-shine";
}

export interface TipCategory {
  id: TipCategoryId;
  name: string;
  description: string;
}

export interface Tip {
  id: string;
  categoryId: TipCategoryId;
  title: string;
  summary: string;
  readMinutes: number;
  intro: string;
  points: string[];
}

export type Route =
  | { name: "home" }
  | { name: "rooms" }
  | { name: "room"; roomId: RoomId }
  | { name: "products" }
  | { name: "product"; productId: string }
  | { name: "calculators"; productId?: "floor-concentrate" | "dish-soap" | "floor-shine" }
  | { name: "tips" }
  | { name: "tip-category"; categoryId: TipCategoryId }
  | { name: "tip"; tipId: string }
  | { name: "assistant" }
  | { name: "shopping" }
  | { name: "profile" }
  | { name: "household" }
  | { name: "privacy" }
  | { name: "plan" };
