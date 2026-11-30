
import { ScrollView, StyleSheet, View } from 'react-native';

import { ScreenHeader } from '@/components/layout/ScreenHeader';
import { DemoNotice } from '@/components/ui/controls';
import { AppText } from '@/components/ui/AppText';
import { useNavigation } from '@/store/NavigationContext';

export function PrivacyScreen() {
  const { goBack } = useNavigation();

  return (
    <>
      <ScreenHeader
        title="Polityka prywatności"
        onBack={goBack}
      />

      <ScrollView
        contentContainerStyle={styles.content}
        showsVerticalScrollIndicator={false}
      >
        <DemoNotice text="Poniższy tekst jest szkicem. Ostateczna polityka prywatności zostanie przygotowana przed publikacją." />

        <View style={styles.paragraphs}>
          <AppText style={styles.text}>
            Konto i dane gospodarstwa są obsługiwane przez Supabase. Aplikacja
            może również przechowywać część danych lokalnie, aby działać i
            synchronizować zmiany.
          </AppText>

          <AppText style={styles.text}>
            Asystent AI przesyła treść wysłanych wiadomości i wybrane zdjęcia
            do OpenAI przez Supabase Edge Function, aby przygotować odpowiedź.
            EcoMeans nie zapisuje historii czatu. Zasady przetwarzania danych
            przez OpenAI wynikają z warunków usługi i ustawień konta projektu.
          </AppText>

          <AppText style={styles.text}>
            Możesz w każdej chwili zresetować dane prototypu w sekcji Profil.
          </AppText>
        </View>
      </ScrollView>
    </>
  );
}

const styles = StyleSheet.create({
  content: {
    paddingHorizontal: 20,
    paddingTop: 8,
    paddingBottom: 24,
    gap: 16,
  },
  paragraphs: {
    gap: 16,
  },
  text: {
    color: '#60646C',
    fontSize: 14,
    lineHeight: 22,
  },
});
