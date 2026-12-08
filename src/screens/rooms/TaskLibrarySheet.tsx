
import { useState } from 'react';
import {
  Pressable,
  StyleSheet,
  View,
} from 'react-native';
import { Check } from 'lucide-react-native';

import { AppText } from '@/components/ui/AppText';
import { findRoom } from '@/data/rooms';
import { TASK_LIBRARY } from '@/data/taskLibrary';
import { useAppStore } from '@/store/AppStoreContext';
import { useToast } from '@/store/ToastContext';
import { todayISO } from '@/lib/dates';
import { frequencyLabel } from '@/lib/tasks';
import { Sheet } from '@/components/ui/Sheet';
import { DemoNotice } from '@/components/ui/controls';
import { fontFamilies } from '@/theme/typography';

export function TaskLibrarySheet({
  onClose,
}: {
  onClose: () => void;
}) {
  const { state, addTask } = useAppStore();
  const { showToast } = useToast();
  const today = todayISO();
  const [addingId, setAddingId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const isAdded = (
    libraryId: string,
    roomId: string,
    title: string,
  ) =>
    state.tasks.some(
      (task) =>
        task.libraryId === libraryId ||
        (task.roomId === roomId && task.title === title),
    );

  const groups = [
    {
      id: 'kitchen',
      name: 'Kuchnia',
      tasks: TASK_LIBRARY.filter((item) => item.id.startsWith('k-')),
    },
    {
      id: 'bathroom',
      name: 'Łazienka',
      tasks: TASK_LIBRARY.filter((item) => item.id.startsWith('b-')),
    },
    {
      id: 'appliances',
      name: 'Sprzęty AGD',
      tasks: TASK_LIBRARY.filter((item) => item.id.startsWith('a-')),
    },
    {
      id: 'other',
      name: 'Pozostałe pomieszczenia',
      tasks: TASK_LIBRARY.filter((item) => item.id.startsWith('o-')),
    },
  ];

  const handleAdd = async (item: (typeof TASK_LIBRARY)[number]) => {
    if (addingId) return;

    setAddingId(item.id);
    setError(null);
    try {
      const saved = await addTask({
        roomId: item.roomId,
        title: item.title,
        frequency: item.frequency,
        customDays: item.customDays,
        customRule: item.customRule,
        startDate: today,
        minutes: item.minutes,
        libraryId: item.id,
        scheduleNote: item.scheduleNote,
        taskClass: item.taskClass,
      });

      if (!saved) {
        setError('Nie udało się dodać czynności. Spróbuj ponownie.');
        return;
      }

      showToast(`Dodano: ${item.title}`);
    } catch (addError) {
      setError(
        addError instanceof Error
          ? addError.message
          : 'Nie udało się dodać czynności. Spróbuj ponownie.',
      );
    } finally {
      setAddingId(null);
    }
  };

  return (
    <Sheet
      title="Biblioteka czynności"
      onClose={onClose}
      fillHeight
    >
      <View style={styles.container}>
        <DemoNotice text="Częstotliwości i czasy są przykładowymi wartościami startowymi. Możesz je zmienić po dodaniu zadania." />
        {error ? (
          <View style={styles.error} accessibilityRole="alert">
            <AppText style={styles.errorText}>{error}</AppText>
          </View>
        ) : null}

        {groups.map((group) => (
          <View key={group.id} style={styles.group}>
            <AppText style={styles.groupTitle}>
              {group.name}
            </AppText>

            <View style={styles.taskList}>
              {group.tasks.map((item) => {
                const added = isAdded(
                  item.id,
                  item.roomId,
                  item.title,
                );

                return (
                  <View
                    key={item.id}
                    style={styles.taskCard}
                  >
                    <View style={styles.taskInfo}>
                      <AppText style={styles.taskTitle}>
                        {item.title}
                      </AppText>

                      <AppText style={styles.taskDetails}>
                        {frequencyLabel(
                          item.frequency,
                          item.customDays,
                          item.scheduleNote,
                        )}
                        {' · '}ok. {item.minutes} min
                        {' · '}
                        {findRoom(item.roomId)?.name}
                      </AppText>
                    </View>

                    <Pressable
                      disabled={added || addingId !== null}
                      onPress={() => void handleAdd(item)}
                      accessibilityRole="button"
                      accessibilityState={{
                        disabled: added || addingId !== null,
                      }}
                      style={({ pressed }) => [
                        styles.addButton,
                        added
                          ? styles.addButtonAdded
                          : styles.addButtonActive,
                        pressed && !added && styles.pressed,
                      ]}
                    >
                      {added ? (
                        <Check
                          size={14}
                          color="#3b742f"
                          strokeWidth={3}
                        />
                      ) : null}

                      <AppText
                        style={[
                          styles.addButtonText,
                          added
                            ? styles.addButtonTextAdded
                            : styles.addButtonTextActive,
                        ]}
                      >
                        {addingId === item.id
                          ? 'Dodawanie…'
                          : added
                            ? 'Dodane'
                            : 'Dodaj'}
                      </AppText>
                    </Pressable>
                  </View>
                );
              })}
            </View>
          </View>
        ))}
      </View>
    </Sheet>
  );
}

const styles = StyleSheet.create({
  container: {
    gap: 24,
    paddingBottom: 12,
  },
  error: {
    borderRadius: 12,
    backgroundColor: '#fcebea',
    padding: 12,
  },
  errorText: {
    color: '#a8322b',
    fontSize: 13,
    lineHeight: 19,
  },
  group: {
    gap: 10,
  },
  groupTitle: {
    color: '#4e4d4d',
    fontSize: 14,
    fontFamily: fontFamilies.bold,
  },
  taskList: {
    gap: 8,
  },
  taskCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    padding: 14,
    borderRadius: 16,
    backgroundColor: '#ffffff',
    elevation: 2,
  },
  taskInfo: {
    flex: 1,
    minWidth: 0,
    gap: 3,
  },
  taskTitle: {
    color: '#4e4d4d',
    fontSize: 14,
    fontFamily: fontFamilies.medium,
  },
  taskDetails: {
    color: '#77766f',
    fontSize: 12,
    lineHeight: 17,
    fontFamily: fontFamilies.regular,
  },
  addButton: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    flexShrink: 0,
    paddingHorizontal: 14,
    paddingVertical: 9,
    borderRadius: 20,
  },
  addButtonActive: {
    backgroundColor: '#3b742f',
  },
  addButtonAdded: {
    backgroundColor: '#edf5e9',
  },
  addButtonText: {
    fontSize: 13,
    fontFamily: fontFamilies.medium,
  },
  addButtonTextActive: {
    color: '#ffffff',
  },
  addButtonTextAdded: {
    color: '#3b742f',
  },
  pressed: {
    opacity: 0.75,
  },
});
