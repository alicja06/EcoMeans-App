import { useState } from "react";
import { ActivityIndicator, Pressable, StyleSheet, View } from "react-native";
import { AppText } from "@/components/ui/AppText";

import { AuthScreen } from "@/auth/AuthScreen";
import { HouseholdChoiceScreen } from "@/auth/HouseholdChoiceScreen";
import { useAuth } from "@/auth/AuthContext";
import { useHousehold } from "@/auth/HouseholdContext";

import { WelcomeScreen } from "@/screens/welcome/WelcomeScreen";
import { OnboardingScreen } from "@/screens/onboarding/OnboardingScreen";

import { ScreenRouter } from "@/components/layout/ScreenRouter";
import { BottomNav } from "@/components/layout/BottomNav";
import { useNavigation } from "@/store/NavigationContext";

export default function HomeScreen() {
  const {
    session,
    loading: authLoading,
    signOut,
    deletionRecoveryStatus,
    deletionRecoveryError,
    retryAccountDeletionRecovery,
  } = useAuth();

  const {
    householdId,
    onboardingComplete,
    loading: householdLoading,
    loadError: householdLoadError,
    refreshHousehold,
  } = useHousehold();

  const { isEditingPlan } = useNavigation();

  const [showWelcome, setShowWelcome] = useState(true);

  if (authLoading || (session && householdLoading)) {
    return (
      <View style={styles.loading}>
        <ActivityIndicator size="large" color="#3b742f" />
        <AppText style={styles.loadingText}>Ładowanie EcoMeans...</AppText>
      </View>
    );
  }

  if (!session) {
    if (showWelcome) {
      return <WelcomeScreen onStart={() => setShowWelcome(false)} />;
    }

    return (
      <AuthScreen
        onAuthenticated={() => setShowWelcome(false)}
        onBack={() => setShowWelcome(true)}
      />
    );
  }

  if (deletionRecoveryStatus && !householdId) {
    const recoveryMessage =
      deletionRecoveryStatus === "pending"
        ? "Usuwanie konta nadal oczekuje. Nie wyślemy ponownie żądania usunięcia."
        : deletionRecoveryStatus === "completed"
          ? "Usunięcie konta zostało potwierdzone. Kończymy lokalne wylogowanie."
          : deletionRecoveryStatus === "checking"
            ? "Sprawdzamy bezpiecznie zapisany status usuwania konta..."
            : "Status operacji nie został potwierdzony.";

    return (
      <View style={styles.recoveryContainer}>
        <AppText style={styles.recoveryTitle}>Usuwanie konta</AppText>
        <AppText style={styles.recoveryMessage}>{recoveryMessage}</AppText>
        {deletionRecoveryError ? (
          <AppText style={styles.recoveryError}>
            {deletionRecoveryError}
          </AppText>
        ) : null}
        <Pressable
          onPress={() => void retryAccountDeletionRecovery()}
          disabled={deletionRecoveryStatus === "checking"}
          style={({ pressed }) => [
            styles.recoveryButton,
            pressed && deletionRecoveryStatus !== "checking"
              ? styles.recoveryButtonPressed
              : null,
            deletionRecoveryStatus === "checking"
              ? styles.recoveryButtonDisabled
              : null,
          ]}
        >
          <AppText style={styles.recoveryButtonText}>
            {deletionRecoveryStatus === "checking"
              ? "Sprawdzanie..."
              : "Sprawdź status ponownie"}
          </AppText>
        </Pressable>
      </View>
    );
  }

  if (householdLoadError && !householdId) {
    return (
      <View style={styles.recoveryContainer}>
        <AppText style={styles.recoveryTitle}>
          Nie udało się odczytać gospodarstwa
        </AppText>
        <AppText style={styles.recoveryMessage}>{householdLoadError}</AppText>
        <Pressable
          onPress={() => void refreshHousehold()}
          style={({ pressed }) => [
            styles.recoveryButton,
            pressed && styles.recoveryButtonPressed,
          ]}
        >
          <AppText style={styles.recoveryButtonText}>Spróbuj ponownie</AppText>
        </Pressable>
      </View>
    );
  }

  if (!householdId) {
    return (
      <HouseholdChoiceScreen
        onHouseholdCreated={async () => {
          await refreshHousehold();
        }}
        onHouseholdJoined={async () => {
          await refreshHousehold();
        }}
        onBackToLogin={async () => {
          await signOut("local");
          setShowWelcome(false);
        }}
      />
    );
  }

  if (!onboardingComplete || isEditingPlan) {
    return <OnboardingScreen />;
  }

  return (
    <View style={styles.app}>
      <View style={styles.content}>
        <ScreenRouter />
      </View>

      <BottomNav />
    </View>
  );
}

const styles = StyleSheet.create({
  loading: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: "#f5e6ce",
    gap: 14,
  },
  loadingText: {
    color: "#4e4d4d",
    fontSize: 16,
  },
  recoveryContainer: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: "#f5e6ce",
    paddingHorizontal: 24,
    gap: 16,
  },
  recoveryTitle: {
    color: "#3b742f",
    fontSize: 24,
    textAlign: "center",
  },
  recoveryMessage: {
    color: "#4e4d4d",
    fontSize: 15,
    lineHeight: 22,
    textAlign: "center",
  },
  recoveryError: {
    color: "#b91c1c",
    fontSize: 13,
    textAlign: "center",
  },
  recoveryButton: {
    backgroundColor: "#3b742f",
    borderRadius: 16,
    paddingHorizontal: 24,
    paddingVertical: 15,
  },
  recoveryButtonPressed: {
    backgroundColor: "#315f27",
  },
  recoveryButtonDisabled: {
    opacity: 0.6,
  },
  recoveryButtonText: {
    color: "#ffffff",
    fontSize: 15,
  },
  app: {
    flex: 1,
    backgroundColor: "#f5e6ce",
  },
  content: {
    flex: 1,
  },
});
