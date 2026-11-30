import { Pressable, StyleSheet, View } from 'react-native';
import { Bookmark, ChevronRight } from 'lucide-react-native';

import { AppText } from '@/components/ui/AppText';
import { findTipCategory, TIPS } from '@/data/tips';
import { ScreenHeader } from '@/components/layout/ScreenHeader';
import { useAppStore } from '@/store/AppStoreContext';
import { useNavigation } from '@/store/NavigationContext';
import { useToast } from '@/store/ToastContext';
import { fontFamilies } from '@/theme/typography';
import type { TipCategoryId } from '@/types';

export function TipCategoryScreen({ categoryId }: { categoryId: TipCategoryId }) {
  const { state, toggleSavedTip } = useAppStore();
  const { goBack, navigate } = useNavigation();
  const { showToast } = useToast();
  const category = findTipCategory(categoryId);
  const tips = TIPS.filter((tip) => tip.categoryId === categoryId);

  return (
    <View style={styles.container}>
      <ScreenHeader
        title={category?.name ?? 'Porady'}
        subtitle={category?.description}
        onBack={goBack}
      />

      <View style={styles.list}>
        {tips.map((tip) => {
          const saved = state.savedTipIds.includes(tip.id);

          return (
            <View key={tip.id} style={styles.tipRow}>
              <Pressable
                onPress={() => navigate({ name: 'tip', tipId: tip.id })}
                accessibilityRole="button"
                style={({ pressed }) => [
                  styles.tipCard,
                  pressed && styles.pressed,
                ]}
              >
                <View style={styles.tipContent}>
                  <AppText style={styles.tipMeta}>
                    {tip.readMinutes} min czytania
                  </AppText>
                  <AppText style={styles.tipTitle}>{tip.title}</AppText>
                  <AppText style={styles.tipSummary} numberOfLines={2}>
                    {tip.summary}
                  </AppText>
                </View>
                <ChevronRight size={18} color="#99968e" />
              </Pressable>

              <Pressable
                onPress={() => {
                  toggleSavedTip(tip.id);
                  showToast(saved ? 'Usunięto z zapisanych' : 'Zapisano poradę');
                }}
                accessibilityRole="button"
                accessibilityLabel={saved ? 'Usuń z zapisanych' : 'Zapisz poradę'}
                accessibilityState={{ selected: saved }}
                style={({ pressed }) => [
                  styles.bookmarkButton,
                  pressed && styles.pressed,
                ]}
              >
                <Bookmark
                  size={20}
                  color="#3b742f"
                  fill={saved ? '#3b742f' : 'transparent'}
                />
              </Pressable>
            </View>
          );
        })}

        {tips.length === 0 && (
          <AppText style={styles.emptyText}>Brak porad w tej kategorii.</AppText>
        )}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  list: {
    paddingHorizontal: 20,
    paddingBottom: 24,
    gap: 12,
  },
  tipRow: {
    flexDirection: 'row',
    gap: 8,
  },
  tipCard: {
    flex: 1,
    minWidth: 0,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    borderRadius: 24,
    backgroundColor: '#ffffff',
    padding: 16,
  },
  tipContent: {
    flex: 1,
  },
  tipMeta: {
    color: '#3b742f',
    fontSize: 12,
    fontFamily: fontFamilies.medium,
  },
  tipTitle: {
    marginTop: 4,
    color: '#4e4d4d',
    fontSize: 15,
    lineHeight: 21,
    fontFamily: fontFamilies.bold,
  },
  tipSummary: {
    marginTop: 4,
    color: '#77766f',
    fontSize: 13,
    lineHeight: 19,
    fontFamily: fontFamilies.regular,
  },
  bookmarkButton: {
    width: 48,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 24,
    backgroundColor: '#ffffff',
  },
  emptyText: {
    paddingVertical: 24,
    color: '#77766f',
    textAlign: 'center',
  },
  pressed: {
    opacity: 0.7,
  },
});
