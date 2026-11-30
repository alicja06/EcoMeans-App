
import { useState } from 'react';
import {
  Pressable,
  ScrollView,
  StyleSheet,
  View,
} from 'react-native';

import {
  CALCULATOR_PRODUCTS,
  type CalculatorProductId,
} from '@/data/calculators';
import { ScreenHeader } from '@/components/layout/ScreenHeader';
import { AppText } from '@/components/ui/AppText';
import { AppTextInput } from '@/components/ui/AppTextInput';
import { useNavigation } from '@/store/NavigationContext';
import { fontFamilies } from '@/theme/typography';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

export function CalculatorsScreen({
  productId,
}: {
  productId?: CalculatorProductId;
}) {
  const { goBack } = useNavigation();
  const insets = useSafeAreaInsets();
  const initialProductId = CALCULATOR_PRODUCTS.some(
    (product) => product.id === productId,
  )
    ? productId
    : undefined;
  const [selectedProductId, setSelectedProductId] =
    useState<CalculatorProductId | undefined>(initialProductId);
  const [dosageId, setDosageId] = useState<string | undefined>();
  const [waterInput, setWaterInput] = useState('5');

  const selectedProduct = CALCULATOR_PRODUCTS.find(
    (product) => product.id === selectedProductId,
  );
  const dosageOptions = selectedProduct?.dosageOptions ?? [];
  const activeDosageId = dosageOptions.some(
    (option) => option.id === dosageId,
  )
    ? dosageId
    : dosageOptions.length > 0
      ? dosageOptions[dosageOptions.length > 1 ? 1 : 0].id
      : undefined;

  const water = Number(waterInput.replace(',', '.'));
  const validWater =
    Number.isFinite(water) && water >= 0.1 && water <= 200;

  const dosage = selectedProduct?.dosageOptions.find(
    (option) => option.id === activeDosageId,
  );

  const result = validWater && selectedProduct && dosage
    ? Math.round(
        (water / selectedProduct.baseWaterLiters) * dosage.mlPerBase,
      )
    : null;

  return (
    <View style={styles.container}>
      <ScreenHeader
        title="Kalkulator"
        subtitle="Dobierz produkt i oblicz dawkę"
        onBack={goBack}
      />

      <ScrollView
        style={styles.scroll}
        contentContainerStyle={[
          styles.content,
          { paddingBottom: Math.max(insets.bottom, 24) },
        ]}
        showsVerticalScrollIndicator={false}
      >
        <AppText style={styles.sectionTitle}>Produkt</AppText>

        <View style={styles.options}>
          {CALCULATOR_PRODUCTS.map((product) => {
            const active = product.id === selectedProductId;

            return (
              <Pressable
                key={product.id}
                onPress={() => {
                  setSelectedProductId(product.id);
                  setDosageId(undefined);
                  setWaterInput('5');
                }}
                accessibilityRole="radio"
                accessibilityState={{ selected: active }}
                style={({ pressed }) => [
                  styles.option,
                  active ? styles.optionActive : styles.optionInactive,
                  pressed && styles.pressed,
                ]}
              >
                <View style={styles.optionText}>
                  <AppText style={styles.optionLabel}>
                    {product.name}
                  </AppText>
                </View>
              </Pressable>
            );
          })}
        </View>

        {selectedProduct ? (
          <>
            {selectedProduct.dosageOptions.length > 0 ? (
              <>
                <AppText
                  style={[styles.sectionTitle, styles.dosageTitle]}
                >
                  Sposób mycia
                </AppText>

                <View style={styles.options}>
                  {selectedProduct.dosageOptions.map((option) => {
                    const active = option.id === activeDosageId;

                    return (
                      <Pressable
                        key={option.id}
                        onPress={() => setDosageId(option.id)}
                        accessibilityRole="radio"
                        accessibilityState={{ selected: active }}
                        style={({ pressed }) => [
                          styles.option,
                          active ? styles.optionActive : styles.optionInactive,
                          pressed && styles.pressed,
                        ]}
                      >
                        <View style={styles.optionText}>
                          <AppText style={styles.optionLabel}>
                            {option.label}
                          </AppText>
                          <AppText style={styles.optionDetail}>
                            {option.detail}
                          </AppText>
                        </View>

                        <AppText style={styles.optionDosage}>
                          {option.mlPerBase} ml / {selectedProduct.baseWaterLiters} l
                        </AppText>
                      </Pressable>
                    );
                  })}
                </View>

                <AppText style={styles.inputLabel}>Ile litrów wody?</AppText>

                <AppTextInput
                  value={waterInput}
                  onChangeText={setWaterInput}
                  keyboardType="decimal-pad"
                  accessibilityLabel="Ilość litrów wody"
                  placeholder="Np. 5"
                  placeholderTextColor="#99968e"
                  style={styles.input}
                />

                {!validWater ? (
                  <AppText style={styles.error}>
                    Podaj liczbę litrów od 0,1 do 200.
                  </AppText>
                ) : null}

                <View style={styles.resultCard}>
                  <AppText style={styles.resultLabel}>
                    Potrzebny koncentrat
                  </AppText>

                  <AppText style={styles.resultValue}>
                    {result !== null ? `${result} ml` : '—'}
                  </AppText>

                  <AppText style={styles.resultDescription}>
                    {result !== null
                      ? `Na ${waterInput.replace('.', ',')} l wody przy wybranym sposobie mycia.`
                      : 'Wpisz poprawną ilość wody.'}
                  </AppText>
                </View>
              </>
            ) : (
              <AppText style={styles.emptyState}>
                Ten kalkulator czeka na dawkowanie z instrukcji użycia.
              </AppText>
            )}

          </>
        ) : (
          <AppText style={styles.emptyState}>
            Wybierz koncentrat, dla którego chcesz obliczyć dawkowanie.
          </AppText>
        )}
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#f5e6ce',
  },
  scroll: {
    flex: 1,
  },
  content: {
    paddingHorizontal: 20,
    paddingTop: 8,
    paddingBottom: 24,
  },
  sectionTitle: {
    marginBottom: 12,
    color: '#4e4d4d',
    fontSize: 16,
    fontFamily: fontFamilies.bold,
  },
  dosageTitle: {
    marginTop: 24,
  },
  options: {
    gap: 8,
  },
  option: {
    minHeight: 68,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    borderWidth: 1,
    borderRadius: 16,
    paddingHorizontal: 16,
    paddingVertical: 14,
    gap: 12,
  },
  optionActive: {
    borderColor: '#3b742f',
    backgroundColor: '#edf4e9',
  },
  optionInactive: {
    borderColor: '#dedbd3',
    backgroundColor: '#ffffff',
  },
  optionText: {
    flex: 1,
  },
  optionLabel: {
    color: '#4e4d4d',
    fontSize: 14,
    fontFamily: fontFamilies.bold,
  },
  optionDetail: {
    marginTop: 3,
    color: '#77766f',
    fontSize: 12,
    fontFamily: fontFamilies.regular,
  },
  optionDosage: {
    color: '#3b742f',
    fontSize: 13,
    fontFamily: fontFamilies.bold,
  },
  pressed: {
    opacity: 0.75,
  },
  inputLabel: {
    marginTop: 24,
    marginBottom: 8,
    color: '#4e4d4d',
    fontSize: 16,
    fontFamily: fontFamilies.bold,
  },
  input: {
    minHeight: 52,
    borderWidth: 1,
    borderColor: '#dedbd3',
    borderRadius: 16,
    backgroundColor: '#ffffff',
    paddingHorizontal: 16,
    paddingVertical: 12,
    color: '#4e4d4d',
    fontSize: 18,
    fontFamily: fontFamilies.bold,
  },
  error: {
    marginTop: 8,
    color: '#c0392b',
    fontSize: 13,
    fontFamily: fontFamilies.bold,
  },
  resultCard: {
    marginTop: 24,
    borderRadius: 24,
    backgroundColor: '#3b742f',
    padding: 24,
    elevation: 3,
  },
  resultLabel: {
    color: '#e4eedf',
    fontSize: 14,
    fontFamily: fontFamilies.bold,
  },
  resultValue: {
    marginTop: 8,
    color: '#ffffff',
    fontSize: 36,
    fontFamily: fontFamilies.bold,
  },
  resultDescription: {
    marginTop: 8,
    color: '#e4eedf',
    fontSize: 13,
    lineHeight: 20,
    fontFamily: fontFamilies.regular,
  },
  emptyState: {
    marginTop: 24,
    color: '#77766f',
    fontSize: 14,
    lineHeight: 20,
    textAlign: 'center',
    fontFamily: fontFamilies.regular,
  },
});
