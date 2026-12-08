
import { useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';

import type { CleaningTask } from '@/types';
import { PET_OPTIONS, SPECIAL_NEED_OPTIONS } from '@/data/home';
import { useAppStore } from '@/store/AppStoreContext';
import { useNavigation } from '@/store/NavigationContext';
import { useToast } from '@/store/ToastContext';
import { formatFullDate, todayISO } from '@/lib/dates';
import {
  buildPlanTasks,
  estimateWeeklyPlanLoad,
  getManualOverloadChanges,
  getTaskPreviewGroup,
  hasManualOverTargetLoad,
  hasUserLoadChanges,
  loadConflictMessage,
  frequencyDescription,
  horizonDates,
  planSubtitle,
} from '@/lib/schedule';
import { ScreenHeader } from '@/components/layout/ScreenHeader';
import { WeekBoard } from '@/components/plan/WeekBoard';
import { TaskSettingsSheet } from '@/components/tasks/TaskSettingsSheet';
import { AppText } from '@/components/ui/AppText';
import { fontFamilies } from '@/theme/typography';

export function WeekPlanScreen() {
  const { state, toggleTaskDone } = useAppStore();
  const { goBack } = useNavigation();
  const { showToast } = useToast();

  const [selected, setSelected] = useState<CleaningTask | null>(null);

  const today = todayISO();
  const dates = horizonDates(today);

  const active = state.tasks.filter(
    (task) => task.enabled && getTaskPreviewGroup(task) !== 'periodic',
  );
  const periodic = state.tasks.filter(
    (task) => task.enabled && getTaskPreviewGroup(task) === 'periodic',
  );
  const weeklyLoad = estimateWeeklyPlanLoad(state.tasks, state.home, today);
  const baselineHome = { ...state.home, taskOverrides: {} };
  const baselineTasks = buildPlanTasks(
    baselineHome,
    today,
    state.excludedLibraryTaskIds ?? [],
  );
  const baselineLoad = estimateWeeklyPlanLoad(baselineTasks, baselineHome, today);
  const manualOverload =
    hasUserLoadChanges(state.tasks, state.home) &&
    hasManualOverTargetLoad(weeklyLoad, baselineLoad);
  const manualOverloadChanges = manualOverload
    ? getManualOverloadChanges(
        state.tasks,
        state.home,
        baselineTasks,
        weeklyLoad,
        baselineLoad,
      )
    : [];
  const selectedPets = PET_OPTIONS.filter((pet) =>
    state.home.pets.includes(pet.id),
  ).map((pet) => pet.label.toLowerCase());
  const selectedNeeds = SPECIAL_NEED_OPTIONS.filter((need) =>
    state.home.specialNeeds.includes(need.id),
  ).map((need) => need.label.toLowerCase());

  const upcoming = state.tasks
    .filter(
      (task) =>
        task.enabled &&
        getTaskPreviewGroup(task) !== 'periodic' &&
        task.dueDate > dates[dates.length - 1],
    )
    .sort((a, b) => a.dueDate.localeCompare(b.dueDate));

  return (
    <View style={styles.container}>
      <ScreenHeader
        title="Twój tydzień"
        subtitle={planSubtitle(state.home, today)}
        onBack={goBack}
      />

      <View style={styles.content}>
        <AppText style={styles.description}>
          Zadania są rozłożone według czasu, częstotliwości i tego,
          co masz w domu. Jeśli jakiś dzień nie wyjdzie, przesuń
          czynność albo pomiń ją tym razem.
        </AppText>
        <AppText style={styles.weeklyLoad}>
          Szacowany czas regularnych czynności w tym tygodniu: {weeklyLoad.estimatedMinutes} min
        </AppText>
        {weeklyLoad.sessionTarget ? (
          <AppText style={styles.weeklyLoad}>
            Orientacyjnie na sesję: {weeklyLoad.sessionTarget.minMinutes}–{weeklyLoad.sessionTarget.maxMinutes} min
          </AppText>
        ) : null}
        {manualOverload ? (
          <View style={styles.loadWarning} accessibilityRole="alert">
            <AppText style={styles.warningText}>
              Trochę obciążyłeś planowany harmonogram! Możesz zmienić czynności i/lub częstotliwość lub zaakceptować obecny plan.
            </AppText>
            <AppText style={styles.warningTitle}>
              Zmiany zwiększające obciążenie:
            </AppText>
            {manualOverloadChanges.length > 0 ? (
              manualOverloadChanges.map((change) => (
                <View key={change.taskId}>
                  <AppText style={styles.warningText}>
                    {change.title}: {change.details.join('; ')}
                  </AppText>
                  <AppText style={styles.warningText}>
                    Sesje:{" "}
                    {change.sessions
                      .map(
                        (session) =>
                          `${formatFullDate(session.date)} (${session.baselineMinutes} → ${session.currentMinutes} min)`,
                      )
                      .join('; ')}
                  </AppText>
                </View>
              ))
            ) : (
              <AppText style={styles.warningText}>
                Sprawdź częstotliwość i czas czynności w sesjach przekraczających zakres.
              </AppText>
            )}
          </View>
        ) : null}
        {!weeklyLoad.feasible ? (
          <View style={styles.loadWarning} accessibilityRole="alert">
            <AppText style={styles.warningTitle}>
              Popraw te kwestie w harmonogramie:
            </AppText>
            {weeklyLoad.conflicts.map((conflict) => (
              <AppText key={`${conflict.reason}-${conflict.date}-${conflict.taskIds.join('-')}`} style={styles.warningText}>
                {loadConflictMessage(conflict, state.tasks)}
              </AppText>
            ))}
          </View>
        ) : null}
        {weeklyLoad.feasible &&
        weeklyLoad.aboveTargetSessions.length > 0 &&
        !manualOverload ? (
          <AppText style={styles.weeklyLoad}>
            Czas niektórych sesji przekracza orientacyjny zakres. Wszystkie wymagane czynności zostały zachowane.
          </AppText>
        ) : null}
        {weeklyLoad.feasible &&
        weeklyLoad.aboveTargetSessions.length === 0 &&
        weeklyLoad.belowTargetSessions.length > 0 ? (
          <AppText style={styles.weeklyLoad}>
            Nie dodano czynności tylko po to, aby wypełnić orientacyjny czas.
          </AppText>
        ) : null}
        {selectedPets.length > 0 ||
        selectedNeeds.length > 0 ||
        state.home.legacyPetNote ||
        state.home.legacySpecialNeedsNote ? (
          <View style={styles.specialNeeds}>
            {selectedPets.length > 0 ? (
              <AppText style={styles.specialNeedsText}>
                Zwierzęta uwzględnione w planie: {selectedPets.join(', ')}.
              </AppText>
            ) : null}
            {selectedNeeds.length > 0 ? (
              <AppText style={styles.specialNeedsText}>
                Potrzeby uwzględnione w planie: {selectedNeeds.join(', ')}.
              </AppText>
            ) : null}
            {state.home.legacyPetNote ? (
              <AppText style={styles.specialNeedsText}>
                Stara notatka o zwierzętach (nie wpływa na plan):{' '}
                {state.home.legacyPetNote}
              </AppText>
            ) : null}
            {state.home.legacySpecialNeedsNote ? (
              <AppText style={styles.specialNeedsText}>
                Stara notatka o potrzebach (nie wpływa na plan):{' '}
                {state.home.legacySpecialNeedsNote}
              </AppText>
            ) : null}
          </View>
        ) : null}

        <WeekBoard
          tasks={active}
          home={state.home}
          today={today}
          dates={dates}
          history={state.history}
          interactive
          onToggle={(task, done) => {
            toggleTaskDone(task.id);
            showToast(
              done ? 'Cofnięto zaznaczenie' : 'Zrobione.',
            );
          }}
          onOpen={(task) =>
            setSelected(
              state.tasks.find((item) => item.id === task.id) ??
                task,
            )
          }
        />

        {periodic.length > 0 ? (
          <View style={styles.upcomingSection}>
            <AppText style={styles.sectionTitle}>Czynności okresowe</AppText>
            <AppText style={styles.periodicSummary}>
              Poza regularnym obciążeniem tygodnia.
            </AppText>
            <View style={styles.upcomingList}>
              {periodic.map((task) => (
                <Pressable
                  key={task.id}
                  onPress={() => setSelected(task)}
                  accessibilityRole="button"
                  style={styles.upcomingItem}
                >
                  <AppText style={styles.upcomingTitle}>{task.title}</AppText>
                  <AppText style={styles.upcomingNote}>
                    {frequencyDescription(task)} · {task.minutes} min · najbliżej: {formatFullDate(task.dueDate)}
                  </AppText>
                </Pressable>
              ))}
            </View>
          </View>
        ) : null}

        {upcoming.length > 0 ? (
          <View style={styles.upcomingSection}>
            <AppText style={styles.sectionTitle}>
              Później, bez pośpiechu
            </AppText>

            <View style={styles.upcomingList}>
              {upcoming.slice(0, 8).map((task) => (
                <Pressable
                  key={task.id}
                  onPress={() => setSelected(task)}
                  accessibilityRole="button"
                  style={styles.upcomingItem}
                >
                  <AppText style={styles.upcomingTitle}>
                    {task.title}
                  </AppText>
                  <AppText style={styles.upcomingNote}>
                    {frequencyDescription(task)}
                  </AppText>
                </Pressable>
              ))}
            </View>
          </View>
        ) : null}
      </View>

      {selected ? (
        <TaskSettingsSheet
          task={selected}
          onClose={() => setSelected(null)}
        />
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#f5e6ce',
  },
  content: {
    paddingHorizontal: 20,
    paddingTop: 8,
    paddingBottom: 32,
    gap: 16,
  },
  description: {
    color: '#77766f',
    fontSize: 13,
    lineHeight: 21,
    fontFamily: fontFamilies.regular,
  },
  weeklyLoad: {
    color: '#3b742f',
    fontSize: 13,
    lineHeight: 20,
    fontFamily: fontFamilies.medium,
  },
  loadWarning: {
    borderRadius: 16,
    backgroundColor: '#fcebea',
    padding: 14,
    gap: 4,
  },
  warningTitle: {
    color: '#a8322b',
    fontSize: 13,
    fontFamily: fontFamilies.medium,
  },
  warningText: {
    color: '#a8322b',
    fontSize: 12,
    lineHeight: 18,
    fontFamily: fontFamilies.regular,
  },
  periodicSummary: {
    marginBottom: 10,
    color: '#77766f',
    fontSize: 12,
    lineHeight: 18,
    fontFamily: fontFamilies.regular,
  },
  specialNeeds: {
    borderRadius: 16,
    backgroundColor: '#f8f2e8',
    paddingHorizontal: 16,
    paddingVertical: 12,
  },
  specialNeedsText: {
    color: '#4e4d4d',
    fontSize: 13,
    lineHeight: 20,
    fontFamily: fontFamilies.regular,
  },
  upcomingSection: {
    marginTop: 8,
  },
  sectionTitle: {
    marginBottom: 10,
    color: '#4e4d4d',
    fontSize: 14,
    fontFamily: fontFamilies.bold,
  },
  upcomingList: {
    gap: 8,
  },
  upcomingItem: {
    borderRadius: 16,
    backgroundColor: '#ffffff',
    padding: 16,
    elevation: 1,
  },
  upcomingTitle: {
    color: '#4e4d4d',
    fontSize: 14,
    lineHeight: 21,
    fontFamily: fontFamilies.medium,
  },
  upcomingNote: {
    color: '#77766f',
    fontSize: 12,
    fontFamily: fontFamilies.regular,
  },
});
