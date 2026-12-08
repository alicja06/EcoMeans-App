import type {
  CleaningScheduleMode,
  CleaningTask,
  CustomFrequencyRule,
  Frequency,
  HomeProfile,
  TaskClass,
} from "@/types";
import {
  personalizeLibraryTasks,
  TASK_LIBRARY,
} from "@/data/taskLibrary";
import {
  addDays,
  formatFullDate,
  formatShortDate,
  formatWeekdayName,
  weekdayIndex,
} from "@/lib/dates";
import { frequencyDays, frequencyLabel, nextDueAfterDone } from "@/lib/tasks";

export type DayKind = "open" | "big" | "rest" | "off";

export interface SessionTargetRange {
  minMinutes: number;
  maxMinutes: number;
}

export interface CalendarRules {
  openWeekdays: number[];
  bigWeekdays: number[];
  restWeekdays: number[];
  sessionTarget: SessionTargetRange | null;
}

export interface PlannedDay {
  date: string;
  kind: DayKind;
  capacity: number | null;
  tasks: CleaningTask[];
}

export interface LoadConflict {
  date: string;
  relatedDate?: string;
  minutes: number;
  capacity: number;
  taskIds: string[];
  reason:
    | "unselected-day"
    | "insufficient-separated-days"
    | "consecutive-vacuum-sessions";
}

export interface WeeklyPlanLoad {
  estimatedMinutes: number;
  weeklyMinutes: number;
  sessionTarget: SessionTargetRange | null;
  belowTargetSessions: { date: string; minutes: number }[];
  aboveTargetSessions: {
    date: string;
    minutes: number;
    taskIds: string[];
  }[];
  excessMinutes: number;
  periodicMinutes: number;
  dailyMinutes: { date: string; minutes: number }[];
  periodicDailyMinutes: { date: string; minutes: number }[];
  feasible: boolean;
  conflicts: LoadConflict[];
}

export interface PlanProposal {
  tasks: CleaningTask[];
  load: WeeklyPlanLoad;
}

const WEEKDAYS = [1, 2, 3, 4, 5, 6, 0];
const DEFAULT_THREE_DAYS = [1, 3, 5];
const DEFAULT_WEEKLY_DAY = 6;
const WHOLE_HOME_VACUUM_LIBRARY_ID = "o-odkurzanie";
const SCHEDULE_OVERRIDE_FIELDS = new Set([
  "frequency",
  "customDays",
  "customRule",
  "dueDate",
]);

export const SCHEDULE_MODE_MISMATCH_MESSAGE =
  "To nie jest zgodne z tym, co ustaliłeś w ankiecie, ale jeśli chcesz, może tak pozostać.";

function validWeekdays(days: number[] | undefined): number[] {
  return [...new Set((days ?? []).filter(
    (day) => Number.isInteger(day) && day >= 0 && day <= 6,
  ))].sort((a, b) => a - b);
}

export function resolveScheduleMode(home: HomeProfile): CleaningScheduleMode {
  if (
    home.scheduleMode === "daily" ||
    home.scheduleMode === "three-days" ||
    home.scheduleMode === "weekly"
  ) {
    return home.scheduleMode;
  }
  if (home.timeBudget === "few-days") return "three-days";
  if (home.timeBudget === "one-day") return "weekly";
  return "daily";
}

export function selectedCleaningDays(home: HomeProfile): number[] {
  const mode = resolveScheduleMode(home);
  if (mode === "daily") return [...WEEKDAYS];

  const selected = validWeekdays(home.cleaningDays);
  if (mode === "three-days") {
    return selected.length > 0 ? selected : [...DEFAULT_THREE_DAYS];
  }

  return [selected[0] ?? DEFAULT_WEEKLY_DAY];
}

export function getTaskClass(task: CleaningTask): TaskClass {
  if (task.taskClass) return task.taskClass;
  if (task.generationInfo?.taskClass) return task.generationInfo.taskClass;

  const catalogTask = task.libraryId
    ? TASK_LIBRARY.find((item) => item.id === task.libraryId)
    : undefined;
  if (catalogTask) return catalogTask.taskClass;

  // Legacy user-created tasks did not store their class explicitly.
  if (
    task.frequency === "monthly" ||
    task.frequency === "quarterly" ||
    (task.frequency === "custom" &&
      ((task.customRule?.unit === "months") ||
        (task.customRule?.unit === "weeks" && task.customRule.interval >= 4) ||
        (task.customRule?.unit === "days" && task.customRule.interval >= 28) ||
        (task.customDays !== null && task.customDays >= 28)))
  ) {
    return "periodic";
  }
  return "regular";
}

export function getTaskPreviewGroup(
  task: CleaningTask,
): "daily" | "regular" | "periodic" {
  if (getTaskClass(task) === "periodic") return "periodic";
  if (
    task.frequency === "daily" ||
    (task.frequency === "custom" &&
      task.customRule?.unit === "days" &&
      task.customRule.interval <= 3) ||
    (task.frequency === "custom" &&
      !task.customRule &&
      task.customDays !== null &&
      task.customDays <= 3)
  ) {
    return "daily";
  }
  return "regular";
}

export function resolveCalendar(home: HomeProfile): CalendarRules {
  const mode = resolveScheduleMode(home);
  const days = selectedCleaningDays(home);
  return {
    openWeekdays: mode === "daily" || mode === "three-days" ? days : [],
    bigWeekdays: mode === "weekly" ? days : [],
    restWeekdays: [],
    sessionTarget:
      mode === "daily"
        ? { minMinutes: 15, maxMinutes: 30 }
        : mode === "three-days"
          ? { minMinutes: 45, maxMinutes: 65 }
          : null,
  };
}

export function dayKind(date: string, calendar: CalendarRules): DayKind {
  const weekday = weekdayIndex(date);
  if (calendar.bigWeekdays.includes(weekday)) return "big";
  if (calendar.openWeekdays.includes(weekday)) return "open";
  if (calendar.restWeekdays.includes(weekday)) return "rest";
  return "off";
}

export function dayCapacity(date: string, calendar: CalendarRules): number | null {
  const kind = dayKind(date, calendar);
  if (kind === "off" || kind === "rest") return 0;
  return null;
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
  _calendar: CalendarRules,
): boolean {
  if (!task.enabled || date < task.dueDate) return false;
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

export function taskScheduleConflictsWithSurvey(
  task: CleaningTask,
  home: HomeProfile,
): boolean {
  if (
    resolveScheduleMode(home) === "daily" ||
    getTaskClass(task) !== "regular"
  ) {
    return false;
  }

  const allowedWeekdays = new Set(selectedCleaningDays(home));
  if (task.frequency === "custom" && task.customRule?.unit === "weeks") {
    return validWeekdays(task.customRule.weekdays).some(
      (weekday) => !allowedWeekdays.has(weekday),
    );
  }

  const intervalDays = frequencyDays(
    task.frequency,
    task.customDays,
    task.customRule,
  );
  let weekday = weekdayIndex(task.dueDate);
  let remainder = intervalDays % 7;
  let divisor = 7;
  while (remainder !== 0) {
    [divisor, remainder] = [remainder, divisor % remainder];
  }
  const cycleLength = 7 / divisor;

  for (let index = 0; index < cycleLength; index += 1) {
    if (!allowedWeekdays.has(weekday)) return true;
    weekday = (weekday + intervalDays) % 7;
  }

  return false;
}

function hasExplicitScheduleOverride(
  task: CleaningTask,
  home: HomeProfile,
): boolean {
  return (
    task.source === "user" ||
    task.libraryId == null ||
    (home.taskOverrides?.[task.id] ?? []).some((field) =>
      SCHEDULE_OVERRIDE_FIELDS.has(field),
    )
  );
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

function projectedDays(task: CleaningTask, dates: string[], calendar: CalendarRules): string[] {
  return dates.filter((date) => isScheduledOn(task, date, calendar));
}

export function estimateWeeklyPlanLoad(
  tasks: CleaningTask[],
  home: HomeProfile,
  today: string,
): WeeklyPlanLoad {
  const calendar = resolveCalendar(home);
  const dates = horizonDates(today);
  const regular = tasks.filter((task) => task.enabled && getTaskClass(task) === "regular");
  const periodic = tasks.filter((task) => task.enabled && getTaskClass(task) === "periodic");
  const dailyMinutes = dates.map((date) => ({
    date,
    minutes: regular.reduce(
      (sum, task) => sum + (isScheduledOn(task, date, calendar) ? Math.max(0, task.minutes) : 0),
      0,
    ),
  }));
  const periodicDailyMinutes = dates.map((date) => ({
    date,
    minutes: periodic.reduce(
      (sum, task) => sum + (isScheduledOn(task, date, calendar) ? Math.max(0, task.minutes) : 0),
      0,
    ),
  }));
  const conflicts: LoadConflict[] = [];
  const allowedWeekdays = new Set(selectedCleaningDays(home));

  if (resolveScheduleMode(home) === "three-days") {
    for (const date of dates) {
      const outsideDayTasks = regular.filter(
        (task) =>
          !hasExplicitScheduleOverride(task, home) &&
          isScheduledOn(task, date, calendar) &&
          !allowedWeekdays.has(weekdayIndex(date)),
      );
      if (outsideDayTasks.length > 0) {
        conflicts.push({
          date,
          minutes: outsideDayTasks.reduce(
            (sum, task) => sum + Math.max(0, task.minutes),
            0,
          ),
          capacity: 0,
          taskIds: outsideDayTasks.map((task) => task.id),
          reason: "unselected-day",
        });
      }
    }

    const vacuumTasks = regular.filter(
      (task) => task.libraryId === WHOLE_HOME_VACUUM_LIBRARY_ID,
    );
    for (const task of vacuumTasks) {
      const occurrenceDates = Array.from({ length: 14 }, (_, index) =>
        addDays(today, index),
      ).filter((date) => isScheduledOn(task, date, calendar));
      const consecutivePair = occurrenceDates.find(
        (date, index) =>
          index > 0 && addDays(occurrenceDates[index - 1], 1) === date,
      );
      if (consecutivePair) {
        const index = occurrenceDates.indexOf(consecutivePair);
        conflicts.push({
          date: occurrenceDates[index - 1],
          relatedDate: consecutivePair,
          minutes: task.minutes,
          capacity: 0,
          taskIds: [task.id],
          reason: "consecutive-vacuum-sessions",
        });
        continue;
      }

      if (
        !hasExplicitScheduleOverride(task, home) &&
        task.generationInfo &&
        task.frequency === "custom" &&
        task.customRule?.unit === "weeks"
      ) {
        const personalizedTask: CleaningTask = {
          ...task,
          frequency: task.generationInfo.personalizedFrequency,
          customDays: task.generationInfo.personalizedCustomDays,
          customRule: task.generationInfo.personalizedCustomRule ?? null,
        };
        const expectedCount = targetCadence(
          personalizedTask,
          selectedCleaningDays(home),
        ).count;
        const scheduledCount = validWeekdays(task.customRule.weekdays).length;
        if (scheduledCount < expectedCount) {
          conflicts.push({
            date: task.dueDate,
            minutes: task.minutes,
            capacity: 0,
            taskIds: [task.id],
            reason: "insufficient-separated-days",
          });
        }
      }
    }
  }

  const weeklyMinutes = dailyMinutes.reduce((sum, day) => sum + day.minutes, 0);
  const periodicMinutes = periodicDailyMinutes.reduce((sum, day) => sum + day.minutes, 0);
  const sessionDays = new Set(
    dates
      .filter((date) =>
        resolveScheduleMode(home) === "daily" ||
        selectedCleaningDays(home).includes(weekdayIndex(date)),
      ),
  );
  const belowTargetSessions = calendar.sessionTarget
    ? dailyMinutes.filter(
        ({ date, minutes }) =>
          sessionDays.has(date) && minutes < calendar.sessionTarget!.minMinutes,
      )
    : [];
  const aboveTargetSessions = calendar.sessionTarget
    ? dailyMinutes
        .filter(
          ({ date, minutes }) =>
            sessionDays.has(date) && minutes > calendar.sessionTarget!.maxMinutes,
        )
        .map(({ date, minutes }) => ({
          date,
          minutes,
          taskIds: regular
            .filter((task) => isScheduledOn(task, date, calendar))
            .map((task) => task.id),
        }))
    : [];
  const excessMinutes = aboveTargetSessions.reduce(
    (sum, session) =>
      sum + Math.max(0, session.minutes - (calendar.sessionTarget?.maxMinutes ?? 0)),
    0,
  );

  return {
    estimatedMinutes: weeklyMinutes,
    weeklyMinutes,
    sessionTarget: calendar.sessionTarget,
    belowTargetSessions,
    aboveTargetSessions,
    excessMinutes,
    periodicMinutes,
    dailyMinutes,
    periodicDailyMinutes,
    feasible: conflicts.length === 0,
    conflicts,
  };
}

export function loadConflictMessage(
  conflict: LoadConflict,
  tasks: CleaningTask[],
): string {
  const taskNames = conflict.taskIds
    .map((taskId) => tasks.find((task) => task.id === taskId)?.title)
    .filter((title): title is string => Boolean(title));
  const taskName = taskNames[0] ?? "Czynność";

  if (conflict.reason === "insufficient-separated-days") {
    return `${taskName} wymaga dwóch sesji w tygodniu z przerwą między nimi. Wybrane dni na to nie pozwalają — zmień wybór dni.`;
  }
  if (conflict.reason === "consecutive-vacuum-sessions") {
    return `${taskName} jest zaplanowane w kolejne dni (${formatFullDate(conflict.date)} i ${formatFullDate(conflict.relatedDate ?? conflict.date)}). Zmień częstotliwość lub dni, aby zostawić przerwę między sesjami.`;
  }

  const taskLabel =
    taskNames.length > 1 ? `Zadania ${taskNames.join(", ")}` : taskName;
  return `${taskLabel} wypada poza wybrane dni (${formatFullDate(conflict.date)}). Zmień dzień zadania albo wybór dni sprzątania.`;
}

const USER_LOAD_OVERRIDE_FIELDS = new Set([
  "frequency",
  "customDays",
  "customRule",
  "dueDate",
  "minutes",
  "enabled",
  "taskClass",
]);

export function hasUserLoadChanges(
  tasks: CleaningTask[],
  home: HomeProfile,
): boolean {
  const taskIds = new Set(tasks.map((task) => task.id));
  if (
    tasks.some(
      (task) => task.source === "user" || task.libraryId === null,
    )
  ) {
    return true;
  }
  return Object.entries(home.taskOverrides ?? {}).some(
    ([taskId, fields]) =>
      taskIds.has(taskId) &&
      fields.some((field) => USER_LOAD_OVERRIDE_FIELDS.has(field)),
  );
}

export function hasManualOverTargetLoad(
  load: WeeklyPlanLoad,
  baseline: WeeklyPlanLoad,
): boolean {
  const baselineByDate = new Map(
    baseline.dailyMinutes.map(({ date, minutes }) => [date, minutes]),
  );
  return load.aboveTargetSessions.some(
    ({ date, minutes }) => minutes > (baselineByDate.get(date) ?? 0),
  );
}

export interface ManualOverloadChange {
  taskId: string;
  title: string;
  details: string[];
  sessions: {
    date: string;
    baselineMinutes: number;
    currentMinutes: number;
  }[];
}

export function getManualOverloadChanges(
  tasks: CleaningTask[],
  home: HomeProfile,
  baselineTasks: CleaningTask[],
  load: WeeklyPlanLoad,
  baselineLoad: WeeklyPlanLoad,
): ManualOverloadChange[] {
  const baselineMinutesByDate = new Map(
    baselineLoad.dailyMinutes.map(({ date, minutes }) => [date, minutes]),
  );
  const overloadedSessions = load.aboveTargetSessions
    .filter(
      ({ date, minutes }) =>
        minutes > (baselineMinutesByDate.get(date) ?? 0),
    )
    .map((session) => ({
      ...session,
      baselineMinutes: baselineMinutesByDate.get(session.date) ?? 0,
    }));
  const baselineById = new Map(
    baselineTasks.map((task) => [task.id, task]),
  );
  const baselineByLibraryId = new Map(
    baselineTasks
      .filter((task) => task.libraryId)
      .map((task) => [task.libraryId!, task]),
  );
  const calendar = resolveCalendar(home);

  return tasks.flatMap((task) => {
    if (!task.enabled || getTaskClass(task) !== "regular") return [];

    const sessions = overloadedSessions
      .filter((session) => session.taskIds.includes(task.id))
      .map((session) => ({
        date: session.date,
        baselineMinutes: session.baselineMinutes,
        currentMinutes: session.minutes,
      }));
    if (sessions.length === 0) return [];

    const baselineTask =
      baselineById.get(task.id) ??
      (task.libraryId ? baselineByLibraryId.get(task.libraryId) : undefined);
    const overrides = home.taskOverrides?.[task.id] ?? [];
    const isAdded = !baselineTask &&
      (task.source === "user" || task.libraryId == null);
    const hasLoadOverride = overrides.some((field) =>
      USER_LOAD_OVERRIDE_FIELDS.has(field),
    );
    if (!isAdded && !hasLoadOverride) return [];

    const addedMinutes = sessions.reduce((sum, session) => {
      const currentContribution = isScheduledOn(task, session.date, calendar)
        ? Math.max(0, task.minutes)
        : 0;
      const baselineContribution =
        baselineTask?.enabled &&
        getTaskClass(baselineTask) === "regular" &&
        isScheduledOn(baselineTask, session.date, calendar)
          ? Math.max(0, baselineTask.minutes)
          : 0;
      return sum + currentContribution - baselineContribution;
    }, 0);
    if (addedMinutes <= 0) return [];

    const details: string[] = [];
    if (isAdded) {
      details.push(`Dodano: ${frequencyDescription(task)} · ${task.minutes} min`);
    } else {
      const frequencyWasEdited = overrides.some((field) =>
        ["frequency", "customDays", "customRule"].includes(field),
      );
      if (frequencyWasEdited) {
        const before = baselineTask
          ? frequencyDescription(baselineTask)
          : "brak w planie bazowym";
        const after = frequencyDescription(task);
        details.push(
          before === after
            ? `Częstotliwość ustawiona ręcznie: ${after}`
            : `Częstotliwość: ${before} → ${after}`,
        );
      }

      if (
        overrides.includes("minutes") &&
        baselineTask &&
        baselineTask.minutes !== task.minutes
      ) {
        details.push(
          `Czas: ${baselineTask.minutes} → ${task.minutes} min na wystąpienie`,
        );
      }
      if (
        overrides.includes("dueDate") &&
        baselineTask &&
        baselineTask.dueDate !== task.dueDate
      ) {
        details.push(`Najbliższy termin: ${baselineTask.dueDate} → ${task.dueDate}`);
      }
      if (
        overrides.includes("taskClass") &&
        baselineTask &&
        getTaskClass(baselineTask) !== getTaskClass(task)
      ) {
        details.push(
          `Rodzaj: ${getTaskClass(baselineTask)} → ${getTaskClass(task)}`,
        );
      }
      if (details.length === 0) {
        details.push(
          `Ustawienie ręczne: ${frequencyDescription(task)} · ${task.minutes} min`,
        );
      }
    }

    return [{ taskId: task.id, title: task.title, details, sessions }];
  });
}

function compareLoad(
  left: number[],
  right: number[],
  target: SessionTargetRange | null,
  activeIndexes: number[],
): number {
  const score = (loads: number[]) => {
    const activeLoads = activeIndexes.map((index) => loads[index] ?? 0);
    if (!target) {
      return [
        Math.max(0, ...activeLoads),
        activeLoads.reduce((sum, value) => sum + value * value, 0),
      ];
    }

    const midpoint = (target.minMinutes + target.maxMinutes) / 2;
    return [
      activeLoads.reduce(
        (sum, value) =>
          sum +
          Math.max(
            0,
            target.minMinutes - value,
            value - target.maxMinutes,
          ),
        0,
      ),
      activeLoads.filter(
        (value) => value < target.minMinutes || value > target.maxMinutes,
      ).length,
      activeLoads.reduce(
        (sum, value) => sum + (value - midpoint) ** 2,
        0,
      ),
    ];
  };
  const leftScore = score(left);
  const rightScore = score(right);
  for (let index = 0; index < leftScore.length; index += 1) {
    if (leftScore[index] !== rightScore[index]) {
      return leftScore[index] - rightScore[index];
    }
  }
  return 0;
}

function loadForCandidate(
  task: CleaningTask,
  dates: string[],
  calendar: CalendarRules,
): number[] {
  const instances = new Set(projectedDays(task, dates, calendar));
  return dates.map((date) => instances.has(date) ? Math.max(0, task.minutes) : 0);
}

function addLoads(target: number[], addition: number[], sign = 1): number[] {
  return target.map((value, index) => value + addition[index] * sign);
}

function dailyPhaseCandidates(task: CleaningTask, today: string): CleaningTask[] {
  if (task.frequency === "daily") return [task];
  if (task.customRule?.unit === "weeks") {
    const baseDays = validWeekdays(task.customRule.weekdays);
    if (baseDays.length === 0) return [task];
    return Array.from({ length: 7 }, (_, shift) => {
      const weekdays = validWeekdays(baseDays.map((day) => (day + shift) % 7));
      const dueDate = horizonDates(today).find((date) => weekdays.includes(weekdayIndex(date)))
        ?? addDays(today, 7);
      return {
        ...task,
        dueDate,
        customRule: { ...task.customRule!, weekdays },
      };
    });
  }

  const interval = Math.max(
    1,
    task.frequency === "custom"
      ? task.customRule?.unit === "days"
        ? task.customRule.interval
        : task.customDays ?? 7
      : frequencyDays(task.frequency, task.customDays, task.customRule),
  );
  const phaseCount = Math.min(7, interval);
  return Array.from({ length: phaseCount }, (_, offset) => ({
    ...task,
    dueDate: addDays(today, offset),
  }));
}

function optimizeDailyPhases(
  tasks: CleaningTask[],
  today: string,
  calendar: CalendarRules,
): CleaningTask[] {
  const dates = horizonDates(today);
  const target = calendar.sessionTarget;
  const activeIndexes = dates.map((_, index) => index);
  const indexed = tasks.map((task) => ({
    task,
    candidates: dailyPhaseCandidates(task, today).map((candidate) => ({
      task: candidate,
      loads: loadForCandidate(candidate, dates, calendar),
    })),
  }));
  const demand = (entry: (typeof indexed)[number]) =>
    entry.task.minutes *
    Math.max(1, entry.candidates[0]?.loads.filter(Boolean).length ?? 0);
  indexed.sort(
    (a, b) =>
      demand(b) - demand(a) ||
      b.task.minutes - a.task.minutes ||
      a.task.id.localeCompare(b.task.id),
  );

  const selected = new Map<string, (typeof indexed)[number]["candidates"][number]>();
  const loads = Array(dates.length).fill(0) as number[];
  for (const entry of indexed) {
    let best = entry.candidates[0];
    let bestLoads = addLoads(loads, best.loads);
    for (const candidate of entry.candidates.slice(1)) {
      const candidateLoads = addLoads(loads, candidate.loads);
      if (compareLoad(candidateLoads, bestLoads, target, activeIndexes) < 0) {
        best = candidate;
        bestLoads = candidateLoads;
      }
    }
    selected.set(entry.task.id, best);
    for (let index = 0; index < loads.length; index += 1) loads[index] = bestLoads[index];
  }

  for (let round = 0; round < 4; round += 1) {
    let changed = false;
    for (const entry of indexed) {
      const current = selected.get(entry.task.id)!;
      const withoutCurrent = addLoads(loads, current.loads, -1);
      let best = current;
      let bestLoads = loads;
      for (const candidate of entry.candidates) {
        const candidateLoads = addLoads(withoutCurrent, candidate.loads);
        if (compareLoad(candidateLoads, bestLoads, target, activeIndexes) < 0) {
          best = candidate;
          bestLoads = candidateLoads;
        }
      }
      if (best !== current) {
        selected.set(entry.task.id, best);
        for (let index = 0; index < loads.length; index += 1) loads[index] = bestLoads[index];
        changed = true;
      }
    }
    if (!changed) break;
  }

  return tasks.map((task) => selected.get(task.id)?.task ?? task);
}

function combinations(values: number[], count: number): number[][] {
  if (count <= 0) return [[]];
  const result: number[][] = [];
  const visit = (start: number, current: number[]) => {
    if (current.length === count) {
      result.push(current);
      return;
    }
    for (let index = start; index <= values.length - (count - current.length); index += 1) {
      visit(index + 1, [...current, values[index]]);
    }
  };
  visit(0, []);
  return result;
}

function hasAdjacentWeekdays(weekdays: number[]): boolean {
  const sorted = validWeekdays(weekdays);
  return sorted.some((day, index) => {
    const next = sorted[(index + 1) % sorted.length];
    return next - day === 1 || (day === 6 && next === 0);
  });
}

function assignmentCost(idealDays: number[], candidateDays: number[]): number {
  if (idealDays.length === 0 || candidateDays.length === 0) return 0;
  let best = Number.POSITIVE_INFINITY;
  const visit = (index: number, remaining: number[], distance: number) => {
    if (index >= idealDays.length) {
      best = Math.min(best, distance);
      return;
    }
    for (const day of remaining) {
      const ideal = idealDays[index];
      const nextDistance =
        distance +
        Math.abs(ideal - day) * 10 +
        (day < ideal ? 1 : 0);
      if (nextDistance <= best) {
        visit(index + 1, remaining.filter((item) => item !== day), nextDistance);
      }
    }
  };
  visit(0, candidateDays, 0);
  return best;
}

function targetCadence(task: CleaningTask, selectedDays: number[]): {
  count: number;
  idealDays: number[];
  intervalWeeks: number;
  intervalMonths?: number;
} {
  const rule = task.customRule;
  if (rule?.unit === "months") {
    return {
      count: 1,
      idealDays: [
        rule.monthlyPattern.type === "weekdayOrdinal"
          ? rule.monthlyPattern.weekday
          : weekdayIndex(task.dueDate),
      ],
      intervalWeeks: 1,
      intervalMonths: rule.interval,
    };
  }
  if (rule?.unit === "weeks") {
    const idealDays = validWeekdays(rule.weekdays);
    const count = Math.min(selectedDays.length, Math.max(1, idealDays.length));
    return {
      count,
      idealDays: (idealDays.length > 0 ? idealDays : [1]).slice(0, count),
      intervalWeeks: rule.interval,
    };
  }

  if (task.frequency === "biweekly") {
    return { count: 1, idealDays: [1], intervalWeeks: 2 };
  }
  if (task.frequency === "weekly") {
    return { count: 1, idealDays: [1], intervalWeeks: 1 };
  }
  if (task.frequency === "monthly" || task.frequency === "quarterly") {
    return {
      count: 1,
      idealDays: [weekdayIndex(task.dueDate)],
      intervalWeeks: 1,
      intervalMonths: task.frequency === "monthly" ? 1 : 3,
    };
  }

  const intervalDays = Math.max(
    1,
    task.frequency === "custom"
      ? rule?.unit === "days"
        ? rule.interval
        : task.customDays ?? 7
      : frequencyDays(task.frequency, task.customDays, rule),
  );
  if (intervalDays >= 28) {
    return {
      count: 1,
      idealDays: [weekdayIndex(task.dueDate)],
      intervalWeeks: 1,
      intervalMonths: Math.max(1, Math.round(intervalDays / 30)),
    };
  }
  if (intervalDays > 7) {
    return {
      count: 1,
      idealDays: [1],
      intervalWeeks: Math.max(1, Math.round(intervalDays / 7)),
    };
  }
  const count = Math.min(
    selectedDays.length,
    intervalDays === 1
      ? selectedDays.length
      : intervalDays <= 3
        ? 2
        : Math.max(1, Math.floor(7 / intervalDays)),
  );
  const idealDays =
    intervalDays === 2
      ? [1, 5]
      : Array.from(
          { length: count },
          (_, index) => (1 + index * intervalDays) % 7,
        );
  return {
    count,
    idealDays: idealDays.slice(0, count),
    intervalWeeks: 1,
  };
}

interface WeekPattern {
  weekdays: number[];
  loads: number[];
  distance: number;
}

function weekPatternCandidates(
  task: CleaningTask,
  selectedDays: number[],
  today: string,
  calendar: CalendarRules,
): WeekPattern[] {
  const cadence = targetCadence(task, selectedDays);
  const dates = horizonDates(today);
  const combinationsForCadence = combinations(selectedDays, cadence.count);
  const separatedVacuumPatterns =
    task.libraryId === WHOLE_HOME_VACUUM_LIBRARY_ID && cadence.count > 1
      ? combinationsForCadence.filter(
          (weekdays) => !hasAdjacentWeekdays(weekdays),
        )
      : combinationsForCadence;
  const weekdaysOptions =
    separatedVacuumPatterns.length > 0
      ? separatedVacuumPatterns
      : task.libraryId === WHOLE_HOME_VACUUM_LIBRARY_ID && cadence.count > 1
        ? combinations(selectedDays, 1)
        : combinationsForCadence;

  return weekdaysOptions.map((weekdays) => {
    const customRule: CustomFrequencyRule = cadence.intervalMonths
      ? {
          unit: "months",
          interval: cadence.intervalMonths,
          monthlyPattern: {
            type: "weekdayOrdinal",
            ordinal: 1,
            weekday: weekdays[0],
          },
        }
      : {
          unit: "weeks",
          interval: cadence.intervalWeeks,
          weekdays,
        };
    const dueDate = cadence.intervalMonths
      ? nextDueAfterDone("custom", null, today, customRule, today)
      : dates.find((date) => weekdays.includes(weekdayIndex(date))) ??
        dates.find((date) => weekdays.includes(weekdayIndex(addDays(date, 7)))) ??
        addDays(today, 7);
    const candidate: CleaningTask = {
      ...task,
      frequency: "custom",
      customDays: null,
      customRule,
      dueDate,
    };
    return {
      weekdays,
      loads: loadForCandidate(candidate, dates, calendar),
      distance: assignmentCost(cadence.idealDays, weekdays),
    };
  });
}

function applyWeekPattern(
  task: CleaningTask,
  pattern: WeekPattern,
  selectedDays: number[],
  today: string,
): CleaningTask {
  const cadence = targetCadence(task, selectedDays);
  const customRule: CustomFrequencyRule = cadence.intervalMonths
    ? {
        unit: "months",
        interval: cadence.intervalMonths,
        monthlyPattern: {
          type: "weekdayOrdinal",
          ordinal: 1,
          weekday: pattern.weekdays[0],
        },
      }
    : {
        unit: "weeks",
        interval: cadence.intervalWeeks,
        weekdays: pattern.weekdays,
      };
  const dueDate = cadence.intervalMonths
    ? nextDueAfterDone("custom", null, today, customRule, today)
    : task.dueDate >= today &&
        pattern.weekdays.includes(weekdayIndex(task.dueDate))
      ? task.dueDate
      : horizonDates(today).find((date) =>
          pattern.weekdays.includes(weekdayIndex(date)),
        ) ?? addDays(today, 7);
  return {
    ...task,
    frequency: "custom",
    customDays: null,
    customRule,
    dueDate,
    scheduleNote: null,
  };
}

function comparePatternScores(
  leftLoads: number[],
  leftDistance: number,
  rightLoads: number[],
  rightDistance: number,
  target: SessionTargetRange | null,
  activeIndexes: number[],
): number {
  return compareLoad(leftLoads, rightLoads, target, activeIndexes) ||
    leftDistance - rightDistance;
}

interface PatternBeamState {
  loads: number[];
  distance: number;
  patterns: WeekPattern[];
}

function balanceWeekPatterns(
  indexed: {
    task: CleaningTask;
    candidates: WeekPattern[];
  }[],
  datesCount: number,
  target: SessionTargetRange | null,
  activeIndexes: number[],
): PatternBeamState {
  let beam: PatternBeamState[] = [{
    loads: Array(datesCount).fill(0) as number[],
    distance: 0,
    patterns: [],
  }];

  for (const entry of indexed) {
    const nextByLoad = new Map<string, PatternBeamState>();
    for (const state of beam) {
      for (const candidate of entry.candidates) {
        const next: PatternBeamState = {
          loads: addLoads(state.loads, candidate.loads),
          distance: state.distance + candidate.distance,
          patterns: [...state.patterns, candidate],
        };
        const key = next.loads.join(",");
        const current = nextByLoad.get(key);
        if (
          !current ||
          comparePatternScores(
            next.loads,
            next.distance,
            current.loads,
            current.distance,
            target,
            activeIndexes,
          ) < 0
        ) {
          nextByLoad.set(key, next);
        }
      }
    }

    beam = [...nextByLoad.values()]
      .sort((left, right) =>
        comparePatternScores(
          left.loads,
          left.distance,
          right.loads,
          right.distance,
          target,
          activeIndexes,
        ),
      )
      .slice(0, 512);
  }

  return beam[0];
}

function optimizeSelectedDayPatterns(
  tasks: CleaningTask[],
  home: HomeProfile,
  today: string,
  calendar: CalendarRules,
): CleaningTask[] {
  const selectedDays = selectedCleaningDays(home);
  const dates = horizonDates(today);
  const indexed = tasks.map((task) => ({
    task,
    candidates: weekPatternCandidates(task, selectedDays, today, calendar),
  }));
  indexed.sort(
    (a, b) =>
      b.task.minutes - a.task.minutes ||
      a.task.id.localeCompare(b.task.id),
  );

  const activeIndexes = dates.flatMap((date, index) =>
    selectedDays.includes(weekdayIndex(date)) ? [index] : [],
  );
  const balanced = balanceWeekPatterns(
    indexed,
    dates.length,
    calendar.sessionTarget,
    activeIndexes,
  );
  const selected = new Map(
    indexed.map((entry, index) => [
      entry.task.id,
      balanced.patterns[index],
    ]),
  );

  return tasks.map((task) => {
    const pattern = selected.get(task.id);
    if (!pattern) return task;
    return applyWeekPattern(task, pattern, selectedDays, today);
  });
}

function nextWeekdayOnOrAfter(date: string, weekday: number): string {
  const offset = (weekday - weekdayIndex(date) + 7) % 7;
  return addDays(date, offset);
}

function applyWeeklyStrategy(
  tasks: CleaningTask[],
  home: HomeProfile,
  today: string,
): CleaningTask[] {
  const day = selectedCleaningDays(home)[0];
  const dueDate = nextWeekdayOnOrAfter(today, day);
  return tasks.map((task) => ({
    ...task,
    frequency: "custom",
    customDays: null,
    customRule: { unit: "weeks", interval: 1, weekdays: [day] },
    dueDate,
    scheduleNote: null,
  }));
}

function nextPeriodicDate(task: CleaningTask, today: string): string {
  return nextDueAfterDone(
    task.frequency,
    task.customDays,
    today,
    task.customRule,
    task.dueDate || today,
  );
}

export function buildSuggestedTasks(
  home: HomeProfile,
  today: string,
  excludedLibraryIds: string[] = [],
): CleaningTask[] {
  const excluded = new Set(excludedLibraryIds);
  return personalizeLibraryTasks(home)
    .filter((item) => !excluded.has(item.id))
    .sort((a, b) => a.priority - b.priority)
    .map((item) => {
      const task: CleaningTask = {
        id: `plan-${item.id}`,
        roomId: item.roomId,
        title: item.title,
        frequency: item.frequency,
        customDays: item.customDays,
        customRule: item.customRule ?? null,
        dueDate: today,
        lastDoneDate: null,
        previousDueDate: null,
        minutes: item.minutes,
        enabled: true,
        libraryId: item.id,
        scheduleNote: item.scheduleNote,
        taskClass: item.taskClass,
        priority: item.priority,
        generationInfo: item.generationInfo,
        source: "plan",
      };
      if (item.taskClass === "periodic") task.dueDate = nextPeriodicDate(task, today);
      return task;
    });
}

export function generatePlanProposal(
  tasks: CleaningTask[],
  home: HomeProfile,
  today: string,
  preserveScheduleForTaskIds: ReadonlySet<string> = new Set(),
): PlanProposal {
  const calendar = resolveCalendar(home);
  const scheduleFields = new Set([
    "frequency",
    "customDays",
    "customRule",
    "dueDate",
    "taskClass",
  ]);
  const preservedTaskIds = new Set(preserveScheduleForTaskIds);
  for (const [taskId, fields] of Object.entries(home.taskOverrides ?? {})) {
    if (fields.some((field) => scheduleFields.has(field))) {
      preservedTaskIds.add(taskId);
    }
  }
  const result = tasks.map((task) => {
    if (preservedTaskIds.has(task.id) || !task.generationInfo) {
      return { ...task };
    }
    return {
      ...task,
      frequency: task.generationInfo.personalizedFrequency,
      customDays: task.generationInfo.personalizedCustomDays,
      customRule: task.generationInfo.personalizedCustomRule ?? null,
    };
  });
  const regular = result.filter(
    (task) => task.enabled && getTaskClass(task) === "regular" &&
      !preservedTaskIds.has(task.id),
  );
  const mode = resolveScheduleMode(home);

  if (mode === "daily") {
    const scheduled = optimizeDailyPhases(regular, today, calendar);
    const byId = new Map(scheduled.map((task) => [task.id, task]));
    for (let index = 0; index < result.length; index += 1) {
      result[index] = byId.get(result[index].id) ?? result[index];
    }
  } else if (mode === "three-days") {
    const scheduled = optimizeSelectedDayPatterns(regular, home, today, calendar);
    const byId = new Map(scheduled.map((task) => [task.id, task]));
    for (let index = 0; index < result.length; index += 1) {
      result[index] = byId.get(result[index].id) ?? result[index];
    }
  } else {
    const weeklyRegular = result.filter(
      (task) =>
        task.enabled &&
        getTaskClass(task) === "regular" &&
        !preservedTaskIds.has(task.id),
    );
    const scheduled = applyWeeklyStrategy(weeklyRegular, home, today);
    const byId = new Map(scheduled.map((task) => [task.id, task]));
    for (let index = 0; index < result.length; index += 1) {
      result[index] = byId.get(result[index].id) ?? result[index];
    }
  }

  const sorted = result.sort(
    (a, b) =>
      a.dueDate.localeCompare(b.dueDate) ||
      (a.priority ?? a.generationInfo?.personalizedPriority ?? 50) -
        (b.priority ?? b.generationInfo?.personalizedPriority ?? 50) ||
      a.title.localeCompare(b.title, "pl"),
  );
  return { tasks: sorted, load: estimateWeeklyPlanLoad(sorted, home, today) };
}

export function generateEditedPlan(
  tasks: CleaningTask[],
  home: HomeProfile,
  today: string,
  preserveScheduleForTaskIds: ReadonlySet<string> = new Set(),
): CleaningTask[] {
  return generatePlanProposal(
    tasks,
    home,
    today,
    preserveScheduleForTaskIds,
  ).tasks;
}

export function buildPlanTasks(
  home: HomeProfile,
  today: string,
  excludedLibraryIds: string[] = [],
): CleaningTask[] {
  return generateEditedPlan(
    buildSuggestedTasks(home, today, excludedLibraryIds),
    home,
    today,
  );
}

export function planSubtitle(home: HomeProfile, today: string): string {
  const dates = horizonDates(today);
  const start = formatWeekdayName(dates[0]);
  const end = formatWeekdayName(dates[dates.length - 1]);
  const range = `${start.charAt(0).toUpperCase()}${start.slice(1)} – ${end}`;
  const mode = resolveScheduleMode(home);
  const label =
    mode === "daily"
      ? "codziennie · 15–30 min na sesję"
      : mode === "three-days"
        ? selectedCleaningDays(home)
            .map((day) => formatWeekdayName(nextWeekdayOnOrAfter(today, day)))
            .join(", ") + " · 45–65 min na sesję"
        : `kilka godzin w jeden dzień · ${formatWeekdayName(nextWeekdayOnOrAfter(today, selectedCleaningDays(home)[0]))}`;
  return `${range} · ${label}`;
}

export function dayHeadline(
  kind: DayKind,
  minutes: number,
): string {
  if (kind === "rest") return "Według potrzeb";
  if (kind === "off") return "Dzień bez sprzątania";
  if (minutes <= 0) return "Lżej tego dnia";
  return `${minutes} min`;
}

export function daySupport(kind: DayKind, taskCount: number): string | null {
  if (kind === "rest") {
    return taskCount > 0
      ? "Możesz tu przenieść coś, co nie wyszło wcześniej."
      : "Odpoczynek lub zadania zaległe.";
  }
  if (kind === "off") return "Nic tu nie jest zaplanowane.";
  if (taskCount === 0) return "Nic nie jest tu wpisane. To nie jest zaległość.";
  return null;
}

export function formatPlanRange(today: string): string {
  const dates = horizonDates(today);
  return `${formatShortDate(dates[0])} – ${formatShortDate(dates[6])}`;
}

export function frequencyDescription(task: CleaningTask): string {
  return task.scheduleNote ??
    frequencyLabel(task.frequency, task.customDays, null, task.customRule);
}
