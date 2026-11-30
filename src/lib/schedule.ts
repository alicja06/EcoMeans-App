
import type {
  CleaningTask,
  CustomFrequencyRule,
  Frequency,
  HomeProfile,
  TimeBudget,
} from "@/types";
import { libraryTasksForHome } from "@/data/taskLibrary";
import { dayPartsLabel, timeBudgetLabel } from "@/data/home";
import {
  addDays,
  daysBetween,
  formatShortDate,
  formatWeekdayName,
  weekdayIndex,
} from "@/lib/dates";
import {
  frequencyDays,
  frequencyLabel,
  nextDueAfterDone,
} from "@/lib/tasks";

export function buildSuggestedTasks(
  home: HomeProfile,
  today: string,
  excludedLibraryIds: string[] = [],
): CleaningTask[] {
  const excluded = new Set(excludedLibraryIds);

  return libraryTasksForHome(home)
    .filter((item) => !excluded.has(item.id))
    .sort((a, b) => a.priority - b.priority)
    .map((item) => ({
      id: `plan-${item.id}`,
      roomId: item.roomId,
      title: item.title,
      frequency: item.frequency,
      customDays: item.customDays ?? null,
      customRule: item.customRule ?? null,
      dueDate: today,
      lastDoneDate: null,
      previousDueDate: null,
      minutes: item.minutes,
      enabled: true,
      libraryId: item.id,
      scheduleNote: item.scheduleNote ?? null,
      source: "plan",
    }));
}

export type DayKind = "open" | "big" | "rest" | "off";

type CalendarStyle = "spread" | "block" | "mix";

export interface CalendarRules {
  openWeekdays: number[];
  bigWeekdays: number[];
  restWeekdays: number[];
  baseMinutes: number;
  bigMinutes: number;
  flexible: boolean;
  style: CalendarStyle;
}

export interface PlannedDay {
  date: string;
  kind: DayKind;
  capacity: number;
  tasks: CleaningTask[];
}

function resolveStyle(home: HomeProfile): CalendarStyle {
  if (
    home.style === "spread" ||
    home.style === "block" ||
    home.style === "mix"
  ) {
    return home.style;
  }

  if (home.timeBudget === "one-day" || home.timeBudget === "few-days") {
    return "block";
  }

  if (home.timeBudget === "flexible") {
    return "spread";
  }

  return "mix";
}

function minutesFor(budget: TimeBudget | null): {
  base: number;
  big: number;
  flexible: boolean;
} {
  switch (budget) {
    case "m10":
      return { base: 15, big: 15, flexible: false };
    case "few-days":
      return { base: 0, big: 60, flexible: false };
    case "one-day":
      return { base: 0, big: 150, flexible: false };
    case "flexible":
      return { base: 40, big: 50, flexible: true };
    case "m20":
    default:
      return { base: 25, big: 60, flexible: false };
  }
}

export function resolveCalendar(home: HomeProfile): CalendarRules {
  const allWeekdays = [1, 2, 3, 4, 5, 6, 0];
  const style = resolveStyle(home);
  const minutes = minutesFor(home.timeBudget);

  let bigWeekdays: number[] = [];
  let openWeekdays: number[] = [];

  if (style === "spread") {
    openWeekdays = allWeekdays;
  } else if (style === "block" && home.timeBudget === "few-days") {
    const prefer = [2, 4, 6, 3, 5, 1, 0];

    bigWeekdays = prefer.slice(0, 3);
    openWeekdays = allWeekdays.filter(
      (day) => !bigWeekdays.includes(day),
    );
  } else {
    bigWeekdays = [6];
    openWeekdays = allWeekdays.filter((day) => day !== 6);
  }

  return {
    openWeekdays,
    bigWeekdays,
    restWeekdays: [],
    baseMinutes: minutes.base,
    bigMinutes: minutes.big,
    flexible: minutes.flexible,
    style,
  };
}

export function dayKind(date: string, calendar: CalendarRules): DayKind {
  const weekday = weekdayIndex(date);

  if (calendar.bigWeekdays.includes(weekday)) return "big";
  if (calendar.openWeekdays.includes(weekday)) return "open";
  if (calendar.restWeekdays.includes(weekday)) return "rest";

  return "off";
}

export function dayCapacity(date: string, calendar: CalendarRules): number {
  const kind = dayKind(date, calendar);

  if (kind === "big") return calendar.bigMinutes;
  if (kind === "open") return calendar.baseMinutes;

  return 0;
}

export interface WeeklyPlanLoad {
  estimatedMinutes: number;
  availableMinutes: number;
  excessMinutes: number;
  periodicMinutes: number;
}

function weeklyOccurrences(task: CleaningTask): number {
  if (getTaskPreviewGroup(task) === "periodic") return 0;

  if (task.frequency === "custom" && task.customRule?.unit === "weeks") {
    const weekdays = new Set(
      task.customRule.weekdays.filter(
        (day) => Number.isInteger(day) && day >= 0 && day <= 6,
      ),
    );
    const occurrences = weekdays.size || 1;
    return occurrences / Math.max(1, task.customRule.interval);
  }

  return 7 / frequencyDays(
    task.frequency,
    task.customDays,
    task.customRule,
  );
}

export function estimateWeeklyPlanLoad(
  tasks: CleaningTask[],
  home: HomeProfile,
  today: string,
): WeeklyPlanLoad {
  const calendar = resolveCalendar(home);
  const dates = horizonDates(today);
  const enabledTasks = tasks.filter((task) => task.enabled);
  const estimatedMinutes = enabledTasks
    .filter((task) => getTaskPreviewGroup(task) !== "periodic")
    .reduce((total, task) => total + task.minutes * weeklyOccurrences(task), 0);
  const periodicMinutes = enabledTasks
    .filter((task) => getTaskPreviewGroup(task) === "periodic")
    .reduce((total, task) => total + task.minutes, 0);
  const availableMinutes = dates.reduce(
    (total, date) => total + dayCapacity(date, calendar),
    0,
  );

  return {
    estimatedMinutes: Math.round(estimatedMinutes),
    availableMinutes,
    excessMinutes: Math.max(0, Math.ceil(estimatedMinutes - availableMinutes)),
    periodicMinutes: Math.round(periodicMinutes),
  };
}

export function fitRoutineTasksToCapacity(
  tasks: CleaningTask[],
  home: HomeProfile,
  today: string,
): CleaningTask[] {
  const result = tasks.map((task) => ({ ...task }));
  const calendar = resolveCalendar(home);
  const availableMinutes = horizonDates(today).reduce(
    (total, date) => total + dayCapacity(date, calendar),
    0,
  );

  for (let attempt = 0; attempt < result.length * 12; attempt += 1) {
    const load = result
      .filter((task) => task.enabled && getTaskPreviewGroup(task) !== "periodic")
      .reduce(
        (total, task) => total + task.minutes * weeklyOccurrences(task),
        0,
      );

    if (load <= availableMinutes) break;

    const candidate = result
      .filter((task) => task.enabled && getTaskPreviewGroup(task) !== "periodic")
      .sort((a, b) =>
        b.minutes * weeklyOccurrences(b) -
        a.minutes * weeklyOccurrences(a)
      )[0];

    if (!candidate) break;

    const before = weeklyOccurrences(candidate);

    if (candidate.frequency === "daily") {
      candidate.frequency = "custom";
      candidate.customDays = 2;
      candidate.customRule = null;
    } else if (candidate.frequency === "custom" && candidate.customRule) {
      if (candidate.customRule.unit === "days") {
        candidate.customRule = {
          ...candidate.customRule,
          interval: Math.max(candidate.customRule.interval + 1, 7),
        };
      } else if (candidate.customRule.unit === "weeks") {
        candidate.customRule = {
          ...candidate.customRule,
          interval: candidate.customRule.interval + 1,
        };
      } else {
        candidate.frequency = "quarterly";
        candidate.customDays = null;
        candidate.customRule = null;
      }
    } else if (candidate.frequency === "custom" && candidate.customDays !== null) {
      const days = candidate.customDays;
      if (days <= 3) {
        candidate.customDays = Math.min(7, days + 1);
      } else if (days < 7) {
        candidate.customDays = 7;
      } else if (days < 14) {
        candidate.customDays = 14;
        candidate.frequency = "custom";
      } else if (days < 28) {
        candidate.customDays = 30;
        candidate.frequency = "monthly";
      } else {
        candidate.frequency = "monthly";
        candidate.customDays = null;
      }
    } else if (candidate.frequency === "weekly") {
      candidate.frequency = "biweekly";
    } else if (candidate.frequency === "biweekly") {
      candidate.frequency = "monthly";
      candidate.customDays = null;
    } else {
      candidate.frequency = "quarterly";
      candidate.customDays = null;
    }

    const after = weeklyOccurrences(candidate);
    candidate.scheduleNote =
      before === after
        ? "Częstotliwość dostosowana do dostępnego czasu"
        : `Częstotliwość dostosowana do limitu: ${frequencyLabel(
            candidate.frequency,
            candidate.customDays,
            null,
            candidate.customRule,
          )}`;
  }

  return result;
}

export function horizonDates(today: string): string[] {
  return Array.from({ length: 7 }, (_, index) => addDays(today, index));
}

export function nextScheduledDate(
  fromDate: string,
  frequency: Frequency,
  customDays: number | null,
  _home: HomeProfile,
  customRule?: CustomFrequencyRule | null,
  anchorDate?: string,
): string {
  return nextDueAfterDone(
    frequency,
    customDays,
    fromDate,
    customRule,
    anchorDate ?? fromDate,
  );
}

export function isScheduledOn(
  task: CleaningTask,
  date: string,
  calendar: CalendarRules,
): boolean {
  void calendar;
  if (!task.enabled) return false;
  if (date < task.dueDate) return false;
  if (task.dueDate === date) return true;

  let occurrence = task.dueDate;

  for (let index = 0; index < 3660; index += 1) {
    occurrence = nextDueAfterDone(
      task.frequency,
      task.customDays,
      occurrence,
      task.customRule,
      task.dueDate,
    );

    if (occurrence === date) return true;
    if (occurrence > date) return false;
  }

  return false;
}

export function tasksForDay(
  tasks: CleaningTask[],
  date: string,
  today: string,
  calendar: CalendarRules,
  doneTaskIds: ReadonlySet<string>,
): CleaningTask[] {
  return tasks.filter((task) => {
    if (doneTaskIds.has(task.id) || task.lastDoneDate === date) return true;
    if (!task.enabled) return false;
    if (date < today) return task.dueDate === date;

    return isScheduledOn(task, date, calendar);
  });
}

function remainingDays(today: string, calendar: CalendarRules): string[] {
  return horizonDates(today).filter((date) => {
    const kind = dayKind(date, calendar);

    return kind === "open" || kind === "big";
  });
}

function stepOf(frequency: Frequency, customDays: number | null): number {
  return Math.max(1, frequencyDays(frequency, customDays));
}

export function buildPlanTasks(
  home: HomeProfile,
  today: string,
  excludedLibraryIds: string[] = [],
): CleaningTask[] {
  const calendar = resolveCalendar(home);
  const days = remainingDays(today, calendar);
  const load = new Map<string, number>();

  const roomLeft = (date: string) =>
    dayCapacity(date, calendar) - (load.get(date) ?? 0);

  const take = (date: string, minutes: number) =>
    load.set(date, (load.get(date) ?? 0) + minutes);

  const library = libraryTasksForHome(home)
    .filter((item) => !excludedLibraryIds.includes(item.id))
    .sort((a, b) => a.priority - b.priority);

  const created: CleaningTask[] = [];

  const push = (item: (typeof library)[number], dueDate: string) => {
    created.push({
      id: `plan-${item.id}`,
      roomId: item.roomId,
      title: item.title,
      frequency: item.frequency,
      customDays: item.customDays,
      customRule: item.customRule ?? null,
      dueDate,
      lastDoneDate: null,
      previousDueDate: null,
      minutes: item.minutes,
      enabled: true,
      libraryId: item.id,
      scheduleNote: item.scheduleNote,
      source: "plan",
    });
  };

  for (const item of library) {
    const step = stepOf(item.frequency, item.customDays);

    if (days.length === 0) {
      push(item, addDays(today, step));
      continue;
    }

    if (step >= 28) {
      const anchor =
        [...days].reverse().find((date) => dayKind(date, calendar) === "big") ??
        days[days.length - 1];

      push(
        item,
        nextDueAfterDone(
          item.frequency,
          item.customDays,
          anchor,
          item.customRule,
          today,
        ),
      );

      continue;
    }

    if (step >= 7) {
      const ranked = [...days].sort((a, b) => {
        const bigA = dayKind(a, calendar) === "big" ? 1 : 0;
        const bigB = dayKind(b, calendar) === "big" ? 1 : 0;

        if (bigA !== bigB) return bigB - bigA;

        return roomLeft(b) - roomLeft(a);
      });

      const fit =
        ranked.find(
          (date) =>
            roomLeft(date) >=
            item.minutes - (dayKind(date, calendar) === "big" ? 10 : 0),
        ) ?? null;

      if (!fit) {
        const anchor = ranked[0];
        push(item, addDays(anchor, 7));
        continue;
      }

      take(fit, item.minutes);
      push(item, fit);
      continue;
    }

    let placed: string | null = null;

    for (let offset = 0; offset < days.length; offset += 1) {
      const start = days[offset];

      if (roomLeft(start) < item.minutes) continue;

      const hits = days.filter(
        (date) => date >= start && daysBetween(start, date) % step === 0,
      );

      const fits = hits.every(
        (date) =>
          roomLeft(date) + (dayKind(date, calendar) === "big" ? 8 : 0) >=
          item.minutes,
      );

      if (!fits) continue;

      hits.forEach((date) => take(date, item.minutes));
      placed = start;
      break;
    }

    if (!placed) {
      const loosest = [...days].sort((a, b) => roomLeft(b) - roomLeft(a))[0];

      if (roomLeft(loosest) >= Math.min(item.minutes, 10)) {
        take(loosest, item.minutes);
        placed = loosest;
      } else {
        placed = addDays(days[days.length - 1], step);
      }
    }

    push(item, placed);
  }

  return created.sort(
    (a, b) =>
      a.dueDate.localeCompare(b.dueDate) ||
      a.title.localeCompare(b.title, "pl"),
  );
}

export type TaskPreviewGroup = "daily" | "regular" | "periodic";

export function getTaskPreviewGroup(task: CleaningTask): TaskPreviewGroup {
  if (task.frequency === "custom" && task.customRule) {
    if (task.customRule.unit === "months") return "periodic";
    if (task.customRule.unit === "weeks") {
      return task.customRule.interval >= 4 ? "periodic" : "regular";
    }
    if (task.customRule.interval <= 3) return "daily";
    if (task.customRule.interval >= 28) return "periodic";
    return "regular";
  }

  if (
    task.frequency === "daily" ||
    (task.frequency === "custom" &&
      task.customDays !== null &&
      task.customDays <= 3)
  ) {
    return "daily";
  }

  if (
    task.frequency === "monthly" ||
    task.frequency === "quarterly" ||
    (task.frequency === "custom" &&
      task.customDays !== null &&
      task.customDays >= 28)
  ) {
    return "periodic";
  }

  return "regular";
}

/**
 * Układa dokładnie te zadania, które użytkownik zaakceptował
 * w edytorze. Nie pobiera ponownie zadań z biblioteki.
 */
export function generateEditedPlan(
  tasks: CleaningTask[],
  home: HomeProfile,
  today: string,
): CleaningTask[] {
  const calendar = resolveCalendar(home);
  const availableDays = remainingDays(today, calendar);
  const load = new Map<string, number>();

  const result = tasks
    .filter((task) => task.enabled)
    .map((task) => ({ ...task }));

  const roomLeft = (date: string) =>
    dayCapacity(date, calendar) - (load.get(date) ?? 0);

  const take = (date: string, minutes: number) => {
    load.set(date, (load.get(date) ?? 0) + minutes);
  };

  const ordered = [...result].sort((a, b) => {
    const priority =
      frequencyDays(a.frequency, a.customDays, a.customRule) -
      frequencyDays(b.frequency, b.customDays, b.customRule);

    return priority || a.title.localeCompare(b.title, "pl");
  });

  for (const task of ordered) {
    const duration = Math.max(1, task.minutes);

    // Własny harmonogram zadania ma pierwszeństwo przed
    // automatycznym rozkładaniem zadań w kalendarzu.
    if (task.frequency === "custom" && task.customRule) {
      if (task.customRule.unit === "months") {
        task.dueDate = nextDueAfterDone(
          task.frequency,
          task.customDays,
          addDays(today, -1),
          task.customRule,
          today,
        );
        continue;
      }

      const firstDue = nextDueAfterDone(
        task.frequency,
        task.customDays,
        addDays(today, -1),
        task.customRule,
        today,
      );

      const horizonEnd = addDays(today, 6);
      let occurrence = firstDue;
      let placed = false;

      while (occurrence >= today && occurrence <= horizonEnd) {
        if (roomLeft(occurrence) >= duration) {
          if (!placed) task.dueDate = occurrence;
          take(occurrence, duration);
          placed = true;
        }
        const nextOccurrence = nextDueAfterDone(
          task.frequency,
          task.customDays,
          occurrence,
          task.customRule,
          today,
        );
        if (nextOccurrence <= occurrence) break;
        occurrence = nextOccurrence;
      }

      continue;
    }

    // Standardowe zadania mogą być rozłożone dla wyrównania obciążenia.
    if (
      task.frequency === "monthly" ||
      task.frequency === "quarterly"
    ) {
      task.dueDate = nextDueAfterDone(
        task.frequency,
        task.customDays,
        today,
        undefined,
        today,
      );
      continue;
    }

    if (availableDays.length === 0) {
      task.dueDate = addDays(today, 1);
      continue;
    }

    const group = getTaskPreviewGroup(task);

    const candidates = [...availableDays].sort((a, b) => {
      const bigA = dayKind(a, calendar) === "big" ? 1 : 0;
      const bigB = dayKind(b, calendar) === "big" ? 1 : 0;

      if (group === "periodic" && bigA !== bigB) {
        return bigB - bigA;
      }

      return roomLeft(b) - roomLeft(a);
    });

    const fit = candidates.find((date) => roomLeft(date) >= duration);

    if (fit) {
      task.dueDate = fit;
      take(fit, duration);
    } else {
      task.dueDate = candidates[0];
      take(candidates[0], duration);
    }
  }

  return result.sort(
    (a, b) =>
      a.dueDate.localeCompare(b.dueDate) ||
      a.title.localeCompare(b.title, "pl"),
  );
}

export function planSubtitle(home: HomeProfile, today: string): string {
  const dates = horizonDates(today);
  const start = formatWeekdayName(dates[0]);
  const end = formatWeekdayName(dates[dates.length - 1]);

  const range = `${start.charAt(0).toUpperCase()}${start.slice(1)} – ${end}`;

  const budget =
    home.timeBudget === "flexible"
      ? "wtedy, kiedy masz czas"
      : timeBudgetLabel(home.timeBudget).toLowerCase();

  return `${range} · ${budget} · ${dayPartsLabel(home.dayParts)}`;
}

export function dayHeadline(
  kind: DayKind,
  minutes: number,
  flexible: boolean,
): string {
  if (kind === "rest") return "Według potrzeb";
  if (kind === "off") return "Poza wybranymi dniami";
  if (flexible) return "Według potrzeb";
  if (minutes <= 0) return "Lżej tego dnia";

  return `${minutes} min`;
}

export function daySupport(kind: DayKind, taskCount: number): string | null {
  if (kind === "rest") {
    return taskCount > 0
      ? "Możesz tu przenieść coś, co nie wyszło wcześniej."
      : "Odpoczynek lub zadania zaległe.";
  }

  if (kind === "off") {
    return "Nic tu nie układam. Możesz dodać zadanie ręcznie, jeśli chcesz.";
  }

  if (taskCount === 0) {
    return "Nic nie jest tu wpisane. To nie jest zaległość.";
  }

  return null;
}

export function formatPlanRange(today: string): string {
  const dates = horizonDates(today);

  return `${formatShortDate(dates[0])} – ${formatShortDate(dates[dates.length - 1])}`;
}
