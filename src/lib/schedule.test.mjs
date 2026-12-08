import assert from "node:assert/strict";
import fs from "node:fs";
import Module, { createRequire } from "node:module";
import path from "node:path";
import test from "node:test";

const require = createRequire(import.meta.url);
const projectRoot = path.resolve(import.meta.dirname, "../..");
const originalResolveFilename = Module._resolveFilename;
const typescript = require("typescript");

Module._resolveFilename = function resolveFilename(request, parent, isMain, options) {
  if (request.startsWith("@/")) {
    const target = path.join(projectRoot, "src", request.slice(2));
    request = fs.existsSync(`${target}.ts`) ? `${target}.ts` : target;
  }
  return originalResolveFilename.call(this, request, parent, isMain, options);
};

Module._extensions[".ts"] = (module, filename) => {
  const source = fs.readFileSync(filename, "utf8");
  const { outputText } = typescript.transpileModule(source, {
    compilerOptions: {
      module: typescript.ModuleKind.CommonJS,
      target: typescript.ScriptTarget.ES2022,
      esModuleInterop: true,
    },
    fileName: filename,
  });
  module._compile(outputText, filename);
};

const schedule = require("./schedule.ts");
const { appReducer } = require("../store/appReducer.ts");
const { emptyHome } = require("../data/home.ts");
const { normalizeHomeProfile } = require("./storage.ts");

const TODAY = "2025-01-06";
const MONDAY_WEDNESDAY_FRIDAY = new Set([1, 3, 5]);

function makeHome(scheduleMode) {
  return {
    ...emptyHome(),
    household: "family",
    smallChildren: true,
    pets: ["dog"],
    specialNeeds: ["dustSensitivity", "frequentCooking"],
    places: ["kitchen", "bathroom", "living", "bedroom", "hallway", "kids"],
    appliances: ["oven", "washer", "dishwasher", "hood"],
    scheduleMode,
    timeBudget:
      scheduleMode === "daily"
        ? "m10"
        : scheduleMode === "three-days"
          ? "few-days"
          : "one-day",
  };
}

function regularTasks(tasks) {
  return tasks.filter(
    (task) => schedule.getTaskPreviewGroup(task) !== "periodic",
  );
}

function dateForOffset(offset) {
  return schedule.horizonDates(TODAY)[offset];
}

function makeTask(id, overrides = {}) {
  return {
    id,
    roomId: "living",
    title: id,
    frequency: "weekly",
    customDays: null,
    customRule: null,
    dueDate: TODAY,
    lastDoneDate: null,
    previousDueDate: null,
    minutes: 10,
    enabled: true,
    libraryId: null,
    scheduleNote: null,
    taskClass: "regular",
    source: "user",
    ...overrides,
  };
}

test("daily mode retains household frequencies and estimates each actual day", () => {
  const home = makeHome("daily");
  const tasks = schedule.buildPlanTasks(home, TODAY);
  const calendar = schedule.resolveCalendar(home);
  const load = schedule.estimateWeeklyPlanLoad(tasks, home, TODAY);
  const countertopTask = tasks.find((task) => task.libraryId === "k-blaty");
  const vacuumTask = tasks.find((task) => task.libraryId === "o-odkurzanie");

  assert.equal(countertopTask.frequency, "daily");
  assert.equal(vacuumTask.customDays, 2);
  assert.deepEqual(calendar.openWeekdays, [1, 2, 3, 4, 5, 6, 0]);
  assert.equal(load.dailyMinutes.length, 7);
  assert.equal(
    load.estimatedMinutes,
    load.dailyMinutes.reduce((sum, day) => sum + day.minutes, 0),
  );
  assert.ok(load.dailyMinutes.every((day) => day.minutes > 0));
  for (const day of load.dailyMinutes) {
    const actualMinutes = regularTasks(tasks)
      .filter((task) => schedule.isScheduledOn(task, day.date, calendar))
      .reduce((sum, task) => sum + task.minutes, 0);
    assert.equal(day.minutes, actualMinutes);
  }
});

test("three-days mode schedules regular work only on Monday, Wednesday and Friday", () => {
  const home = makeHome("three-days");
  const tasks = schedule.buildPlanTasks(home, TODAY);
  const calendar = schedule.resolveCalendar(home);
  const countertopTask = tasks.find((task) => task.libraryId === "k-blaty");
  const sinkTasks = ["k-zlew", "b-umywalka", "b-toaleta"].map((libraryId) =>
    tasks.find((task) => task.libraryId === libraryId),
  );

  assert.deepEqual(calendar.openWeekdays, [1, 3, 5]);
  assert.equal(countertopTask.frequency, "custom");
  assert.deepEqual(countertopTask.customRule.weekdays, [1, 3, 5]);
  for (const task of sinkTasks) {
    assert.equal(task.customRule.weekdays.length, 2);
    assert.equal(task.scheduleNote, null);
    assert.equal(
      schedule.horizonDates(TODAY).filter((date) =>
        schedule.isScheduledOn(task, date, calendar),
      ).length,
      2,
    );
  }
  assert.ok(tasks.length === schedule.buildSuggestedTasks(home, TODAY).length);

  for (const task of regularTasks(tasks)) {
    for (const date of schedule.horizonDates(TODAY)) {
      if (schedule.isScheduledOn(task, date, calendar)) {
        assert.ok(MONDAY_WEDNESDAY_FRIDAY.has(new Date(`${date}T00:00:00`).getDay()));
      }
    }
  }

  const load = schedule.estimateWeeklyPlanLoad(tasks, home, TODAY);
  assert.deepEqual(
    load.dailyMinutes.filter((day) => day.minutes === 0).map((day) => day.date),
    [dateForOffset(1), dateForOffset(3), dateForOffset(5), dateForOffset(6)],
  );
});

test("three-day strategy distributes equal weekly tasks across available sessions", () => {
  const home = {
    ...emptyHome(),
    scheduleMode: "three-days",
    cleaningDays: [1, 3, 5],
  };
  const tasks = [
    makeTask("weekly-40-a", { minutes: 40 }),
    makeTask("weekly-40-b", { minutes: 40 }),
    makeTask("weekly-40-c", { minutes: 40 }),
    makeTask("weekly-20-a", { minutes: 20 }),
    makeTask("weekly-20-b", { minutes: 20 }),
    makeTask("weekly-20-c", { minutes: 20 }),
  ];
  const load = schedule.generatePlanProposal(tasks, home, TODAY).load;

  assert.deepEqual(
    load.dailyMinutes
      .filter((day) => day.minutes > 0)
      .map((day) => day.minutes),
    [60, 60, 60],
  );
  assert.equal(load.feasible, true);
});

test("weekly mode puts every regular task on Saturday and keeps periodic tasks separate", () => {
  const home = makeHome("weekly");
  const tasks = schedule.buildPlanTasks(home, TODAY);
  const regular = regularTasks(tasks);
  const periodic = tasks.filter(
    (task) => schedule.getTaskPreviewGroup(task) === "periodic",
  );
  const load = schedule.estimateWeeklyPlanLoad(tasks, home, TODAY);
  const saturday = dateForOffset(5);
  const calendar = schedule.resolveCalendar(home);

  assert.equal(schedule.dayCapacity(saturday, calendar), null);
  assert.ok(regular.length > 0);
  assert.ok(regular.every((task) => task.frequency === "custom"));
  assert.ok(
    regular.every(
      (task) =>
        task.customRule?.unit === "weeks" &&
        task.customRule.interval === 1 &&
        task.customRule.weekdays.length === 1 &&
        task.customRule.weekdays[0] === 6,
    ),
  );
  assert.ok(regular.every((task) => task.dueDate === saturday));
  assert.ok(periodic.some((task) => task.libraryId === "o-okna"));
  assert.ok(periodic.some((task) => task.libraryId === "k-piekarnik"));
  assert.ok(periodic.some((task) => task.libraryId === "a-pralka"));
  assert.ok(periodic.some((task) => task.libraryId === "a-zmywarka"));
  assert.ok(periodic.some((task) => task.libraryId === "k-okap"));
  assert.equal(
    periodic.find((task) => task.libraryId === "k-piekarnik").frequency,
    "quarterly",
  );
  assert.equal(load.dailyMinutes.find((day) => day.date === saturday).minutes, load.estimatedMinutes);
  assert.ok(load.dailyMinutes.every((day) => day.minutes === 0 || day.date === saturday));
  assert.equal(load.periodicMinutes, 0);
  assert.ok(periodic.every((task) => task.dueDate > dateForOffset(6)));

  const { nextDueAfterDone } = require("./tasks.ts");
  const nextAfterLateCompletion = nextDueAfterDone(
    regular[0].frequency,
    regular[0].customDays,
    "2025-01-07",
    regular[0].customRule,
    regular[0].dueDate,
  );
  assert.equal(nextAfterLateCompletion, saturday);
});

test("manual task frequency and day survive generation and reducer edits", () => {
  const home = makeHome("daily");
  const original = {
    id: "manual-task",
    roomId: "kitchen",
    title: "Ręcznie ustawione zadanie",
    frequency: "custom",
    customDays: null,
    customRule: { unit: "weeks", interval: 1, weekdays: [2, 4] },
    dueDate: "2025-01-08",
    lastDoneDate: null,
    previousDueDate: null,
    minutes: 25,
    enabled: true,
    libraryId: null,
    scheduleNote: null,
    source: "plan",
  };
  const generated = schedule.generateEditedPlan(
    [original, { ...original, id: "disabled-task", enabled: false }],
    home,
    TODAY,
    new Set([original.id, "disabled-task"]),
  );

  assert.deepEqual(
    generated.find((task) => task.id === original.id),
    original,
  );
  assert.equal(generated.find((task) => task.id === "disabled-task").enabled, false);

  let state = {
    ...require("../data/initialState.ts").createInitialState(),
    tasks: [],
  };
  state = appReducer(state, { type: "addTask", task: original });
  state = appReducer(state, {
    type: "updateTask",
    taskId: original.id,
    patch: { dueDate: "2025-01-10", frequency: "weekly" },
  });
  assert.equal(state.tasks[0].dueDate, "2025-01-10");
  assert.equal(state.tasks[0].frequency, "weekly");

  const reopened = schedule.generateEditedPlan(
    state.tasks,
    home,
    TODAY,
    new Set([original.id]),
  );
  state = appReducer(state, {
    type: "acceptPlan",
    tasks: reopened,
    home,
    excludedLibraryTaskIds: [],
  });
  assert.equal(state.tasks[0].dueDate, "2025-01-10");
  assert.equal(state.tasks[0].frequency, "weekly");

  state = appReducer(state, { type: "deleteTask", taskId: original.id });
  assert.equal(state.tasks.length, 0);
});

test("old saved homes infer a schedule mode from their legacy time budget", () => {
  const base = emptyHome();
  const legacyHome = normalizeHomeProfile(
    { timeBudget: "one-day", weekdays: true, weekends: false },
    base,
  );

  assert.equal(legacyHome.scheduleMode, "weekly");
  assert.equal(schedule.resolveScheduleMode(legacyHome), "weekly");
});

test("three-day mapping maps an every-three-day task to Monday and Friday", () => {
  const home = {
    ...emptyHome(),
    scheduleMode: "three-days",
    cleaningDays: [1, 3, 5],
  };
  const task = makeTask("every-three-days", {
    frequency: "custom",
    customDays: 3,
    dueDate: TODAY,
  });
  const generated = schedule.generatePlanProposal([task], home, TODAY);
  const result = generated.tasks[0];

  assert.deepEqual(result.customRule, {
    unit: "weeks",
    interval: 1,
    weekdays: [1, 5],
  });
  assert.deepEqual(
    schedule.horizonDates(TODAY).filter((date) =>
      schedule.isScheduledOn(result, date, schedule.resolveCalendar(home)),
    ),
    [dateForOffset(0), dateForOffset(4)],
  );
  assert.equal(generated.load.feasible, true);
});

test("changing selected days remaps automatic cadence but preserves manual schedule overrides", () => {
  const mondayWednesdayFridayHome = {
    ...emptyHome(),
    scheduleMode: "three-days",
    cleaningDays: [1, 3, 5],
  };
  const task = makeTask("personalized-three-day-task", {
    frequency: "custom",
    customDays: 3,
    generationInfo: {
      baseFrequency: "custom",
      baseCustomDays: 3,
      personalizedFrequency: "custom",
      personalizedCustomDays: 3,
      appliedRules: [],
      inclusionReason: "Wybrane pomieszczenie.",
      taskClass: "regular",
      basePriority: 1,
      personalizedPriority: 1,
    },
  });
  const first = schedule.generatePlanProposal(
    [task],
    mondayWednesdayFridayHome,
    TODAY,
  ).tasks[0];
  const tuesdayThursdaySaturdayHome = {
    ...mondayWednesdayFridayHome,
    cleaningDays: [2, 4, 6],
  };
  const remapped = schedule.generatePlanProposal(
    [first],
    tuesdayThursdaySaturdayHome,
    TODAY,
  ).tasks[0];

  assert.deepEqual(first.customRule.weekdays, [1, 5]);
  assert.deepEqual(remapped.customRule.weekdays, [2, 4]);

  const edited = {
    ...first,
    customRule: { unit: "weeks", interval: 1, weekdays: [3] },
    dueDate: "2025-01-08",
  };
  const editedHome = {
    ...tuesdayThursdaySaturdayHome,
    taskOverrides: {
      [task.id]: ["customRule", "dueDate"],
    },
  };
  const preserved = schedule.generatePlanProposal(
    [edited],
    editedHome,
    TODAY,
  ).tasks[0];

  assert.deepEqual(preserved.customRule.weekdays, [3]);
  assert.equal(preserved.dueDate, "2025-01-08");
  assert.equal(
    schedule.taskScheduleConflictsWithSurvey(
      preserved,
      editedHome,
    ),
    true,
  );
  assert.equal(
    schedule.estimateWeeklyPlanLoad([preserved], editedHome, TODAY).feasible,
    true,
  );
});

test("three-day mapping handles close ideal days without duplicate sessions", () => {
  const home = {
    ...emptyHome(),
    scheduleMode: "three-days",
    cleaningDays: [2, 3],
  };
  const task = makeTask("close-frequency", {
    frequency: "custom",
    customDays: 3,
  });
  const result = schedule.generatePlanProposal([task], home, TODAY).tasks[0];
  const scheduledDays = result.customRule.weekdays;

  assert.equal(new Set(scheduledDays).size, scheduledDays.length);
  assert.equal(scheduledDays.length, 2);
  assert.ok(scheduledDays.every((day) => home.cleaningDays.includes(day)));
});

test("three-day strategy retains monthly cadence instead of making it weekly", () => {
  const home = {
    ...emptyHome(),
    scheduleMode: "three-days",
    cleaningDays: [1, 3, 5],
  };
  const task = makeTask("monthly-regular", {
    frequency: "monthly",
    dueDate: TODAY,
  });
  const result = schedule.generatePlanProposal([task], home, TODAY).tasks[0];

  assert.equal(result.frequency, "custom");
  assert.deepEqual(result.customRule, {
    unit: "months",
    interval: 1,
    monthlyPattern: {
      type: "weekdayOrdinal",
      ordinal: 1,
      weekday: 1,
    },
  });
  assert.ok(result.dueDate > TODAY);
});

test("three-day strategy uses selected days and keeps daily tasks out of other days", () => {
  const home = {
    ...emptyHome(),
    scheduleMode: "three-days",
    cleaningDays: [2, 4],
  };
  const task = makeTask("daily-task", { frequency: "daily" });
  const generated = schedule.generatePlanProposal([task], home, TODAY);
  const result = generated.tasks[0];

  assert.deepEqual(result.customRule.weekdays, [2, 4]);
  assert.ok(
    schedule.horizonDates(TODAY)
      .filter((date) =>
        schedule.isScheduledOn(result, date, schedule.resolveCalendar(home)),
      )
      .every((date) => home.cleaningDays.includes(new Date(`${date}T00:00:00`).getDay())),
  );
});

test("whole-home vacuuming avoids adjacent sessions and reports when selected days prevent spacing", () => {
  const task = makeTask("whole-home-vacuum", {
    frequency: "custom",
    customDays: 2,
    libraryId: "o-odkurzanie",
    source: "plan",
    generationInfo: {
      personalizedFrequency: "custom",
      personalizedCustomDays: 2,
      personalizedCustomRule: null,
    },
  });
  const spacedHome = {
    ...emptyHome(),
    scheduleMode: "three-days",
    cleaningDays: [1, 2, 5],
  };
  const spaced = schedule.generatePlanProposal([task], spacedHome, TODAY);
  const spacedDays = spaced.tasks[0].customRule.weekdays;

  assert.equal(spacedDays.length, 2);
  assert.equal(
    spacedDays.some((day, index) => {
      const next = spacedDays[(index + 1) % spacedDays.length];
      return next - day === 1 || (day === 6 && next === 0);
    }),
    false,
  );
  assert.equal(spaced.load.feasible, true);

  const adjacentHome = { ...spacedHome, cleaningDays: [1, 2] };
  const unableToSpace = schedule.generatePlanProposal(
    [task],
    adjacentHome,
    TODAY,
  );
  assert.deepEqual(
    unableToSpace.load.conflicts.map(({ reason }) => reason),
    ["insufficient-separated-days"],
  );
  assert.match(
    schedule.loadConflictMessage(
      unableToSpace.load.conflicts[0],
      unableToSpace.tasks,
    ),
    /wybrane dni na to nie pozwalają/i,
  );

  const corrected = schedule.generatePlanProposal(
    [task],
    { ...spacedHome, cleaningDays: [1, 3] },
    TODAY,
  );
  assert.equal(corrected.load.feasible, true);
  assert.deepEqual(corrected.load.conflicts, []);

  const manuallyAdjacent = {
    ...task,
    frequency: "custom",
    customDays: null,
    customRule: { unit: "weeks", interval: 1, weekdays: [1, 2] },
    source: "user",
  };
  const manualLoad = schedule.estimateWeeklyPlanLoad(
    [manuallyAdjacent],
    spacedHome,
    TODAY,
  );
  assert.deepEqual(
    manualLoad.conflicts.map(({ reason }) => reason),
    ["consecutive-vacuum-sessions"],
  );
  const manuallyCorrected = {
    ...manuallyAdjacent,
    customRule: { unit: "weeks", interval: 1, weekdays: [1, 3] },
  };
  assert.deepEqual(
    schedule.estimateWeeklyPlanLoad(
      [manuallyCorrected],
      spacedHome,
      TODAY,
    ).conflicts,
    [],
  );
});

test("three-day frequency display shows scheduled days instead of daily cadence", () => {
  const home = {
    ...emptyHome(),
    scheduleMode: "three-days",
    cleaningDays: [1, 3, 5],
  };
  const task = makeTask("daily-countertops", { frequency: "daily" });
  const scheduled = schedule.generatePlanProposal([task], home, TODAY).tasks[0];
  const description = schedule.frequencyDescription(scheduled);

  assert.notEqual(description, "Codziennie");
  assert.match(description, /poniedziałki/);
  assert.match(description, /środy/);
  assert.match(description, /piątki/);
});

test("manual daily frequency survives non-daily strategies with a survey mismatch warning", () => {
  for (const [scheduleMode, cleaningDays, dueDate] of [
    ["three-days", [1, 3, 5], TODAY],
    ["weekly", [6], "2025-01-20"],
  ]) {
    const task = makeTask("manual-daily", {
      frequency: "daily",
      libraryId: "k-blaty",
      source: "plan",
      dueDate,
    });
    const home = {
      ...emptyHome(),
      scheduleMode,
      cleaningDays,
      taskOverrides: { [task.id]: ["frequency"] },
    };
    const proposal = schedule.generatePlanProposal([task], home, TODAY);

    assert.equal(proposal.tasks[0].frequency, "daily");
    assert.equal(proposal.load.feasible, true);
    assert.deepEqual(proposal.load.conflicts, []);
    assert.equal(
      schedule.taskScheduleConflictsWithSurvey(
        proposal.tasks[0],
        home,
      ),
      true,
    );
  }
});

test("the schedule mismatch clears as soon as the task frequency matches selected days", () => {
  const home = {
    ...emptyHome(),
    scheduleMode: "three-days",
    cleaningDays: [1, 3, 5],
  };
  const daily = makeTask("frequency-correction", {
    frequency: "daily",
    dueDate: TODAY,
  });

  assert.equal(schedule.taskScheduleConflictsWithSurvey(daily, home), true);

  const corrected = {
    ...daily,
    frequency: "weekly",
  };
  assert.equal(schedule.taskScheduleConflictsWithSurvey(corrected, home), false);
});

test("saving a corrected frequency updates the active task and removes its warning", () => {
  const task = makeTask("saved-frequency-correction", {
    frequency: "daily",
    libraryId: "k-blaty",
    source: "plan",
  });
  const home = {
    ...emptyHome(),
    scheduleMode: "three-days",
    cleaningDays: [1, 3, 5],
  };
  const state = {
    ...require("../data/initialState.ts").createInitialState(),
    tasks: [task],
    home,
  };
  assert.equal(schedule.taskScheduleConflictsWithSurvey(task, home), true);

  const saved = appReducer(state, {
    type: "updateTask",
    taskId: task.id,
    patch: {
      frequency: "weekly",
      customDays: null,
      customRule: null,
    },
  });

  assert.equal(saved.tasks[0].frequency, "weekly");
  assert.equal(
    schedule.taskScheduleConflictsWithSurvey(saved.tasks[0], saved.home),
    false,
  );
  assert.ok(saved.home.taskOverrides[task.id].includes("frequency"));
});

test("weekly task on a selected weekday is not flagged due to its initial due date", () => {
  const task = makeTask("weekly-sunday-custom", {
    frequency: "custom",
    customRule: { unit: "weeks", interval: 1, weekdays: [0] },
    dueDate: "2025-01-06",
  });
  const home = {
    ...emptyHome(),
    scheduleMode: "three-days",
    cleaningDays: [0, 1, 3],
  };

  assert.equal(
    schedule.taskScheduleConflictsWithSurvey(task, home),
    false,
  );

  const weeklyTask = makeTask("weekly-sunday", {
    frequency: "weekly",
    dueDate: "2025-01-12",
  });
  assert.equal(
    schedule.taskScheduleConflictsWithSurvey(weeklyTask, home),
    false,
  );
  assert.equal(
    schedule.taskScheduleConflictsWithSurvey(weeklyTask, {
      ...home,
      cleaningDays: [1, 3, 5],
    }),
    true,
  );
});

test("weekly strategy schedules every regular task once and has no capacity limit", () => {
  const home = {
    ...emptyHome(),
    scheduleMode: "weekly",
    cleaningDays: [4],
  };
  const tasks = [
    makeTask("long-a", { minutes: 180 }),
    makeTask("long-b", { minutes: 210, frequency: "custom", customDays: 2 }),
  ];
  const proposal = schedule.generatePlanProposal(tasks, home, TODAY);
  const calendar = schedule.resolveCalendar(home);

  assert.ok(proposal.load.feasible);
  assert.equal(proposal.load.sessionTarget, null);
  for (const task of proposal.tasks) {
    assert.deepEqual(task.customRule, {
      unit: "weeks",
      interval: 1,
      weekdays: [4],
    });
    assert.equal(
      schedule.horizonDates(TODAY).filter((date) =>
        schedule.isScheduledOn(task, date, calendar),
      ).length,
      1,
    );
  }
});

test("daily strategy balances tasks into its 15–30 minute target when possible", () => {
  const dailyHome = { ...emptyHome(), scheduleMode: "daily" };
  const dailyTasks = Array.from({ length: 7 }, (_, index) =>
    makeTask(`daily-weekly-${index}`, { minutes: 15 }),
  );
  const dailyProposal = schedule.generatePlanProposal(dailyTasks, dailyHome, TODAY);
  assert.equal(dailyProposal.load.feasible, true);
  assert.deepEqual(dailyProposal.load.sessionTarget, {
    minMinutes: 15,
    maxMinutes: 30,
  });
  assert.deepEqual(
    dailyProposal.load.dailyMinutes.map((day) => day.minutes),
    Array(7).fill(15),
  );
  assert.equal(dailyProposal.tasks.length, 7);
});

test("three-day strategy balances sessions into its 45–65 minute target", () => {
  const fewDaysHome = {
    ...emptyHome(),
    scheduleMode: "three-days",
    cleaningDays: [1, 3, 5],
  };
  const fewDaysTasks = Array.from({ length: 3 }, (_, index) =>
    makeTask(`session-${index}`, { minutes: 45 }),
  );
  const fewDaysProposal = schedule.generatePlanProposal(
    fewDaysTasks,
    fewDaysHome,
    TODAY,
  );
  assert.equal(fewDaysProposal.load.feasible, true);
  assert.deepEqual(fewDaysProposal.load.sessionTarget, {
    minMinutes: 45,
    maxMinutes: 65,
  });
  assert.deepEqual(
    fewDaysProposal.load.dailyMinutes
      .filter((day) => day.minutes > 0)
      .map((day) => day.minutes),
    [45, 45, 45],
  );
  assert.equal(fewDaysProposal.tasks.length, 3);
});

test("ten minutes above the former session cap is a target deviation, not an error", () => {
  const home = {
    ...emptyHome(),
    scheduleMode: "three-days",
    cleaningDays: [1, 3, 5],
  };
  const proposal = schedule.generatePlanProposal(
    [makeTask("formerly-over-cap", { minutes: 70 })],
    home,
    TODAY,
  );

  assert.equal(proposal.load.feasible, true);
  assert.equal(proposal.load.aboveTargetSessions.length, 1);
  assert.equal(proposal.load.aboveTargetSessions[0].minutes, 70);
  assert.equal(proposal.load.excessMinutes, 5);
  assert.deepEqual(proposal.load.conflicts, []);
});

test("generator does not add tasks to fill the lower end of a target range", () => {
  const home = { ...emptyHome(), scheduleMode: "daily" };
  const input = [
    makeTask("small-weekly-task", {
      minutes: 5,
      source: "plan",
      libraryId: "k-blaty",
    }),
  ];
  const proposal = schedule.generatePlanProposal(input, home, TODAY);

  assert.equal(proposal.tasks.length, 1);
  assert.equal(proposal.tasks[0].frequency, "weekly");
  assert.equal(proposal.load.weeklyMinutes, 5);
  assert.equal(proposal.load.belowTargetSessions.length, 7);
});

test("mode B maps automatic daily data into selected weekly sessions", () => {
  const home = {
    ...emptyHome(),
    scheduleMode: "three-days",
    cleaningDays: [1, 3, 5],
  };
  const oldAutomaticTask = makeTask("old-auto-daily", {
    frequency: "daily",
    scheduleNote: "Codziennie",
    source: "plan",
    libraryId: "k-blaty",
  });
  const proposal = schedule.generatePlanProposal(
    [oldAutomaticTask],
    home,
    TODAY,
  );
  const result = proposal.tasks[0];

  assert.equal(result.frequency, "custom");
  assert.deepEqual(result.customRule, {
    unit: "weeks",
    interval: 1,
    weekdays: [1, 3, 5],
  });
  assert.equal(result.scheduleNote, null);
  assert.equal(
    schedule.frequencyDescription(result),
    "Co 1 tydzień – poniedziałki, środy, piątki",
  );
});

test("manual overload warning requires an explicit user change that increases a session", () => {
  const home = {
    ...emptyHome(),
    scheduleMode: "three-days",
    cleaningDays: [1, 3, 5],
    taskOverrides: { "edited-session": ["minutes"] },
  };
  const baseline = schedule.generatePlanProposal(
    [makeTask("edited-session", { minutes: 60 })],
    { ...home, taskOverrides: {} },
    TODAY,
  ).load;
  const changedTasks = [
    makeTask("edited-session", { minutes: 70 }),
  ];
  const changed = schedule.generatePlanProposal(changedTasks, home, TODAY).load;

  assert.equal(schedule.hasUserLoadChanges(changedTasks, home), true);
  assert.equal(schedule.hasManualOverTargetLoad(changed, baseline), true);
  assert.equal(schedule.hasManualOverTargetLoad(changed, changed), false);
  const changes = schedule.getManualOverloadChanges(
    changedTasks,
    home,
    [makeTask("edited-session", { minutes: 60 })],
    changed,
    baseline,
  );
  assert.deepEqual(changes, [
    {
      taskId: "edited-session",
      title: "edited-session",
      details: ["Czas: 60 → 70 min na wystąpienie"],
      sessions: [
        {
          date: TODAY,
          baselineMinutes: 60,
          currentMinutes: 70,
        },
      ],
    },
  ]);
  assert.equal(
    schedule.hasUserLoadChanges(
      [
        makeTask("old-automatic-task", {
          frequency: "daily",
          source: "plan",
          libraryId: "k-blaty",
        }),
      ],
      emptyHome(),
    ),
    false,
  );
});

test("periodic class is explicit and independent of the interval", () => {
  const shortPeriodic = makeTask("periodic-14", {
    frequency: "custom",
    customDays: 14,
    taskClass: "periodic",
    dueDate: "2025-01-09",
  });
  const longRegular = makeTask("regular-30", {
    frequency: "custom",
    customDays: 30,
    taskClass: "regular",
  });

  assert.equal(schedule.getTaskPreviewGroup(shortPeriodic), "periodic");
  assert.equal(schedule.getTaskPreviewGroup(longRegular), "regular");
  const modeC = {
    ...emptyHome(),
    scheduleMode: "weekly",
    cleaningDays: [6],
  };
  const result = schedule.generatePlanProposal(
    [shortPeriodic, longRegular],
    modeC,
    TODAY,
  );
  assert.equal(result.tasks.find((task) => task.id === "periodic-14").frequency, "custom");
  assert.equal(result.tasks.find((task) => task.id === "periodic-14").customDays, 14);
  assert.equal(result.tasks.find((task) => task.id === "periodic-14").dueDate, "2025-01-09");
  assert.equal(result.tasks.find((task) => task.id === "regular-30").customRule.weekdays[0], 6);
});

test("balcony sweeping remains a monthly periodic task", () => {
  const home = {
    ...makeHome("daily"),
    places: [...makeHome("daily").places, "balcony"],
  };
  const balcony = schedule.buildSuggestedTasks(home, TODAY).find(
    (task) => task.libraryId === "o-balkon",
  );

  assert.equal(balcony.frequency, "monthly");
  assert.equal(schedule.getTaskClass(balcony), "periodic");
  assert.equal(schedule.frequencyDescription(balcony), "Co miesiąc");
});

test("periodic minutes are excluded from routine totals and capacity checks", () => {
  const home = { ...emptyHome(), scheduleMode: "daily" };
  const routine = makeTask("routine", {
    frequency: "daily",
    minutes: 15,
  });
  const periodic = makeTask("periodic-due-today", {
    frequency: "custom",
    customDays: 14,
    taskClass: "periodic",
    minutes: 10,
  });
  const load = schedule.estimateWeeklyPlanLoad(
    [routine, periodic],
    home,
    TODAY,
  );

  assert.equal(load.weeklyMinutes, 15 * 7);
  assert.equal(load.periodicMinutes, 10);
  assert.equal(load.periodicDailyMinutes.find((day) => day.date === TODAY).minutes, 10);
  assert.equal(load.feasible, true);
  assert.deepEqual(load.conflicts, []);
});

test("personalization combines household needs and leaves task duration unchanged by mode", () => {
  const home = {
    ...makeHome("daily"),
    specialNeeds: ["dustSensitivity", "remoteWork", "frequentCooking"],
  };
  const tasks = schedule.buildSuggestedTasks(home, TODAY);
  const dusting = tasks.find((task) => task.libraryId === "o-kurz");
  const vacuuming = tasks.find((task) => task.libraryId === "o-odkurzanie");
  const sink = tasks.find((task) => task.libraryId === "k-zlew");
  const baseMinutes = tasks.find((task) => task.libraryId === "o-podlogi").minutes;
  const weeklyHome = { ...home, scheduleMode: "weekly", timeBudget: "one-day" };
  const weeklyFloor = schedule
    .buildSuggestedTasks(weeklyHome, TODAY)
    .find((task) => task.libraryId === "o-podlogi");

  assert.equal(dusting.generationInfo.baseFrequency, "weekly");
  assert.deepEqual(dusting.generationInfo.appliedRules, [
    "Wrażliwość na kurz zwiększa częstotliwość ścierania kurzu.",
    "Praca zdalna zwiększa częstotliwość ścierania kurzu.",
  ]);
  assert.equal(dusting.customRule.weekdays.length, 2);
  assert.ok(vacuuming.generationInfo.appliedRules.length >= 3);
  assert.equal(sink.generationInfo.appliedRules.length, 2);
  assert.equal(weeklyFloor.minutes, baseMinutes);
});

test("custom rooms and appliances do not receive invented catalog tasks", () => {
  const catalogHome = {
    ...emptyHome(),
    appliances: ["aircon"],
    places: ["bathroom"],
  };
  const airConditioning = schedule
    .buildSuggestedTasks(catalogHome, TODAY)
    .find((task) => task.libraryId === "a-klima");
  assert.equal(airConditioning.roomId, "other");

  const home = {
    ...emptyHome(),
    scheduleMode: "daily",
    places: ["custom:attic"],
    customRooms: [{ id: "custom:attic", name: "Strych" }],
    customAppliances: [{ id: "custom-appliance", name: "Nawilżacz" }],
  };

  assert.deepEqual(schedule.buildSuggestedTasks(home, TODAY), []);
});

test("vacuuming and floor washing are whole-home tasks in other", () => {
  const home = {
    ...emptyHome(),
    places: ["kitchen"],
  };
  const tasks = schedule.buildSuggestedTasks(home, TODAY);
  const vacuuming = tasks.find((task) => task.libraryId === "o-odkurzanie");
  const floorWashing = tasks.find((task) => task.libraryId === "o-podlogi");

  assert.equal(vacuuming.title, "Odkurzanie całego domu");
  assert.equal(vacuuming.roomId, "other");
  assert.equal(floorWashing.title, "Mycie podłóg w całym domu");
  assert.equal(floorWashing.roomId, "other");
});

test("accepting an edited plan persists new task frequency overrides", () => {
  const task = makeTask("plan-k-blaty", {
    frequency: "daily",
    libraryId: "k-blaty",
    source: "plan",
    generationInfo: {
      personalizedFrequency: "custom",
      personalizedCustomDays: 3,
      personalizedCustomRule: null,
    },
  });
  const initialState = require("../data/initialState.ts").createInitialState();
  const home = {
    ...initialState.home,
    scheduleMode: "three-days",
    cleaningDays: [1, 3, 5],
    taskOverrides: { [task.id]: ["frequency"] },
  };
  const state = {
    ...initialState,
    tasks: [task],
    home: {
      ...home,
      taskOverrides: { [task.id]: ["minutes"] },
    },
  };
  const accepted = appReducer(state, {
    type: "acceptPlan",
    tasks: [task],
    home,
    excludedLibraryTaskIds: [],
  });

  assert.equal(accepted.tasks[0].frequency, "daily");
  assert.deepEqual(
    new Set(accepted.home.taskOverrides[task.id]),
    new Set(["minutes", "frequency"]),
  );
  assert.equal(
    schedule.generateEditedPlan(accepted.tasks, accepted.home, TODAY)[0]
      .frequency,
    "daily",
  );
});

test("manual task edits and task classification survive reducer and legacy normalization", () => {
  const task = makeTask("edited-task");
  let state = {
    ...require("../data/initialState.ts").createInitialState(),
    tasks: [],
  };
  state = appReducer(state, { type: "addTask", task });
  state = appReducer(state, {
    type: "updateTask",
    taskId: task.id,
    patch: {
      frequency: "custom",
      customDays: 4,
      dueDate: "2025-01-09",
      taskClass: "periodic",
    },
  });

  assert.deepEqual(
    new Set(state.home.taskOverrides[task.id]),
    new Set(["frequency", "customDays", "dueDate", "taskClass"]),
  );
  assert.equal(state.home.taskClasses[task.id], "periodic");

  const normalized = normalizeHomeProfile(
    JSON.parse(JSON.stringify(state.home)),
    emptyHome(),
  );
  assert.deepEqual(normalized.taskOverrides[task.id], state.home.taskOverrides[task.id]);
  assert.equal(normalized.taskClasses[task.id], "periodic");

  state = appReducer(state, { type: "deleteTask", taskId: task.id });
  assert.equal(state.home.taskOverrides[task.id], undefined);
  assert.equal(state.home.taskClasses[task.id], undefined);
});
