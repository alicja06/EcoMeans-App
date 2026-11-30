
import {
  Pressable,
  StyleSheet,
  View,
} from 'react-native';
import { Image } from 'expo-image';

import { AppText } from '@/components/ui/AppText';
import { TIP_CATEGORIES } from '@/data/tips';
import { TIP_CATEGORY_ICONS } from '@/components/icons/categoryIcons';
import { useNavigation } from '@/store/NavigationContext';
import { ScreenHeader } from '@/components/layout/ScreenHeader';
import { fontFamilies } from '@/theme/typography';

export function TipsScreen() {
  const { navigate } = useNavigation();

  return (
    <View style={styles.container}>
      <ScreenHeader
        title="Porady"
        subtitle="Baza wiedzy o sprzątaniu"
      />

      <Image
        source={require('@/assets/images/latajace-zielone-liscie-ilustracja.svg')}
        contentFit="contain"
        accessible={false}
        pointerEvents="none"
        style={styles.leafDecoration}
      />

      <View style={styles.categories}>
        {TIP_CATEGORIES.map((item) => {
          const Icon = TIP_CATEGORY_ICONS[item.id];

          return (
            <Pressable
              key={item.id}
              onPress={() =>
                navigate({ name: 'tip-category', categoryId: item.id })
              }
              accessibilityRole="button"
              style={({ pressed }) => [
                styles.categoryCard,
                styles.categoryCardInactive,
                pressed && styles.pressed,
              ]}
            >
              <View style={styles.categoryIcon}>
                <Icon size={20} color="#3b742f" />
              </View>

              <View style={styles.categoryText}>
                <AppText style={styles.categoryName}>
                  {item.name}
                </AppText>

                <AppText style={styles.categoryDescription}>
                  {item.description}
                </AppText>
              </View>
            </Pressable>
          );
        })}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    paddingBottom: 24,
  },
  leafDecoration: {
    alignSelf: 'flex-end',
    width: 96,
    height: 44,
    marginTop: -8,
    marginRight: 20,
    marginBottom: -16,
    opacity: 0.75,
  },
  categories: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'space-between',
    rowGap: 12,
    paddingHorizontal: 20,
    paddingTop: 8,
    paddingBottom: 24,
  },
  categoryCard: {
    width: '48%',
    minHeight: 142,
    padding: 16,
    borderWidth: 1,
    borderRadius: 24,
    gap: 12,
  },
  categoryCardActive: {
    borderColor: '#3b742f',
    backgroundColor: '#edf4e9',
  },
  categoryCardInactive: {
    borderColor: 'transparent',
    backgroundColor: '#ffffff',
    elevation: 2,
    shadowColor: '#000000',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.06,
    shadowRadius: 5,
  },
  categoryIcon: {
    width: 40,
    height: 40,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 16,
    backgroundColor: '#e8f0e3',
  },
  categoryText: {
    flex: 1,
    gap: 4,
  },
  categoryName: {
    color: '#4e4d4d',
    fontSize: 14,
    fontFamily: fontFamilies.bold,
  },
  categoryDescription: {
    color: '#77766f',
    fontSize: 12,
    lineHeight: 17,
    fontFamily: fontFamilies.regular,
  },
  tipsList: {
    paddingHorizontal: 20,
    gap: 12,
  },
  tipRow: {
    flexDirection: 'row',
    alignItems: 'stretch',
    gap: 8,
  },
  tipCard: {
    flex: 1,
    minWidth: 0,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    padding: 16,
    borderRadius: 24,
    backgroundColor: '#ffffff',
    elevation: 2,
    shadowColor: '#000000',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.06,
    shadowRadius: 5,
  },
  tipCardPressed: {
    opacity: 0.75,
  },
  tipContent: {
    flex: 1,
    minWidth: 0,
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
    fontFamily: fontFamilies.bold,
    lineHeight: 21,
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
    flexShrink: 0,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 24,
    backgroundColor: '#ffffff',
    elevation: 2,
    shadowColor: '#000000',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.06,
    shadowRadius: 5,
  },
  bookmarkPressed: {
    opacity: 0.65,
  },
  pressed: {
    opacity: 0.75,
  },
  emptyText: {
    paddingVertical: 24,
    color: '#77766f',
    fontSize: 14,
    fontFamily: fontFamilies.regular,
    textAlign: 'center',
  },
});
