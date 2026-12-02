import { useEffect, useRef, useState } from "react";
import {
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Switch,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { AppText } from "@/components/ui/AppText";
import { AppTextInput } from "@/components/ui/AppTextInput";
import {
  Bell,
  ChevronRight,
  Info,
  LogOut,
  Shield,
  Trash2,
  User,
  Users,
} from "lucide-react-native";

import { useAuth } from "@/auth/AuthContext";
import { useHousehold } from "@/auth/HouseholdContext";
import { dayPartsLabel, timeBudgetLabel } from "@/data/home";
import { useAppStore } from "@/store/AppStoreContext";
import { useNavigation } from "@/store/NavigationContext";
import { useToast } from "@/store/ToastContext";
import { ScreenHeader } from "@/components/layout/ScreenHeader";
import { PRODUCTS } from "@/data/products";
import { TIPS } from "@/data/tips";
import {
  checkAccountDeletionStatus,
  createAccountDeletionOperation,
  loadAccountDeletionOperation,
  requestAccountDeletion,
  saveAccountDeletionRecoveryHint,
  saveAccountDeletionOperation,
  type AccountDeletionOperation,
  type AccountDeletionStatus,
} from "@/lib/accountDeletion";

const COLORS = {
  green: "#3b742f",
  lightGreen: "#e8f0e2",
  cream: "#f5e6ce",
  text: "#4e4d4d",
  muted: "#77766f",
  white: "#ffffff",
  border: "#e8e1d5",
  danger: "#c0392b",
  dangerLight: "#fbe9e7",
};

export function ProfileScreen() {
  const { state, updateProfile } = useAppStore();
  const { navigate, resetTo, startPlanEditing } = useNavigation();
  const { user, signOut, finalizeAccountDeletion } = useAuth();
  const { householdId, householdName } = useHousehold();
  const { showToast } = useToast();
  const insets = useSafeAreaInsets();
  const accountActionLock = useRef(false);

  const [nameDraft, setNameDraft] = useState(state.profile.name);
  const [accountOpen, setAccountOpen] = useState(false);
  const [confirmDeleteAccount, setConfirmDeleteAccount] = useState(false);
  const [accountAction, setAccountAction] = useState<
    "signOut" | "deleteAccount" | "checkDeletion" | null
  >(null);
  const [accountError, setAccountError] = useState<string | null>(null);
  const [deletionOperation, setDeletionOperation] =
    useState<AccountDeletionOperation | null>(null);
  const [deletionStatus, setDeletionStatus] = useState<
    AccountDeletionStatus | "unverified" | null
  >(null);

  const favorites = PRODUCTS.filter((product) =>
    state.favoriteProductIds.includes(product.id),
  );

  const savedTips = TIPS.filter((tip) => state.savedTipIds.includes(tip.id));

  const { notifications } = state.profile;

  useEffect(() => {
    if (!accountOpen || !user) return;
    let active = true;
    const userId = user.id;

    async function restoreDeletionStatus() {
      setDeletionOperation(null);
      setDeletionStatus(null);
      setAccountError(null);

      try {
        const operation = await loadAccountDeletionOperation(userId);
        if (!active || !operation) return;

        setDeletionOperation(operation);
        setDeletionStatus("unverified");
        try {
          const status = await checkAccountDeletionStatus(operation);
          if (!active) return;
          setDeletionStatus(status);

          if (status === "completed") {
            try {
              await finalizeAccountDeletion(operation);
            } catch {
              if (active) {
                setDeletionStatus("completed");
                setAccountError(
                  "Usunięcie zostało potwierdzone, ale lokalne wylogowanie nie powiodło się. Sprawdź status ponownie.",
                );
              }
            }
          }
        } catch {
          if (active) {
            setDeletionStatus("unverified");
            setAccountError(
              "Nie udało się potwierdzić statusu. Operacja jest zachowana; sprawdź status ponownie.",
            );
          }
        }
      } catch {
        if (active) {
          setDeletionStatus(null);
          setAccountError(
            "Nie udało się odczytać bezpiecznie zapisanej operacji usuwania konta.",
          );
        }
      }
    }

    void restoreDeletionStatus();
    return () => {
      active = false;
    };
  }, [accountOpen, user, finalizeAccountDeletion]);

  const notificationOptions = [
    ["reminders", "Przypomnienia o zadaniach"],
    ["dailySummary", "Podsumowanie dnia"],
    ["newTips", "Nowe porady"],
  ] as const;

  function handleSaveName() {
    updateProfile({ name: nameDraft.trim() });
    showToast("Zapisano imię");
  }

  function closeAccount() {
    if (accountAction || accountActionLock.current) return;

    setAccountOpen(false);
    setConfirmDeleteAccount(false);
    setAccountError(null);
  }

  async function handleSignOut() {
    if (accountActionLock.current) return;
    accountActionLock.current = true;
    setAccountAction("signOut");
    setAccountError(null);

    try {
      await signOut();
      setAccountOpen(false);
      resetTo({ name: "home" });
    } catch {
      console.error("Nie udało się wylogować.");
      setAccountError("Nie udało się wylogować. Spróbuj ponownie.");
    } finally {
      accountActionLock.current = false;
      setAccountAction(null);
    }
  }

  async function handleDeleteAccount() {
    if (accountActionLock.current) return;
    accountActionLock.current = true;
    setAccountAction("deleteAccount");
    setAccountError(null);
    let operation = deletionOperation;
    let operationSaved = Boolean(operation);
    let requestStarted = false;

    try {
      if (!user) {
        throw new Error("An authenticated user is required.");
      }

      operation ??= await loadAccountDeletionOperation(user.id);
      operationSaved = Boolean(operation);

      if (!operation) {
        operation = await createAccountDeletionOperation(user.id);
        await saveAccountDeletionOperation(user.id, operation);
        operationSaved = true;
      }

      if (operation.userId !== user.id) {
        throw new Error("The saved operation belongs to another account.");
      }

      await saveAccountDeletionRecoveryHint(user.id, user.email ?? null);
      setDeletionOperation(operation);
      setDeletionStatus("unverified");
      requestStarted = true;
      let status: AccountDeletionStatus;
      try {
        status = await requestAccountDeletion(operation);
      } catch {
        try {
          status = await checkAccountDeletionStatus(operation);
        } catch {
          setDeletionStatus("unverified");
          setAccountError(
            "Nie udało się potwierdzić wyniku. Operacja została zachowana; sprawdź jej status przed ponowieniem.",
          );
          return;
        }
      }

      setDeletionStatus(status);
      if (status === "pending") {
        setAccountError(
          "Usuwanie oczekuje na zakończenie. Sprawdź status przed ponowieniem próby.",
        );
        return;
      }

      try {
        const finalStatus = await finalizeAccountDeletion(operation);
        setDeletionStatus(finalStatus);
        if (finalStatus === "pending") {
          setAccountError(
            "Operacja oczekuje na zakończenie. Sprawdź status przed ponowieniem.",
          );
        }
      } catch {
        setDeletionStatus("completed");
        setAccountError(
          "Usunięcie zostało potwierdzone, ale lokalne wylogowanie nie powiodło się. Sprawdź status ponownie.",
        );
      }
    } catch {
      if (!operationSaved || !operation) {
        setAccountError(
          "Nie udało się przygotować bezpiecznej operacji. Usuwanie konta nie zostało rozpoczęte. Zaktualizuj aplikację i spróbuj ponownie.",
        );
      } else {
        setDeletionOperation(requestStarted ? operation : null);
        setDeletionStatus(requestStarted ? "unverified" : null);
        setAccountError(
          requestStarted
            ? "Nie udało się potwierdzić wyniku. Operacja została zachowana; sprawdź jej status przed ponowieniem."
            : "Żądanie usunięcia nie zostało wysłane. Operacja została zachowana i można bezpiecznie spróbować ponownie.",
        );
      }
    } finally {
      accountActionLock.current = false;
      setAccountAction(null);
    }
  }

  async function handleCheckDeletionStatus() {
    if (accountActionLock.current) return;
    accountActionLock.current = true;
    setAccountAction("checkDeletion");
    setAccountError(null);
    let operation: AccountDeletionOperation | null = null;
    let status: AccountDeletionStatus | null = null;

    try {
      if (!user) {
        throw new Error("An authenticated user is required.");
      }

      operation =
        deletionOperation ?? (await loadAccountDeletionOperation(user.id));

      if (!operation) {
        setDeletionStatus("unverified");
        setAccountError("Nie znaleziono zapisanej operacji do sprawdzenia.");
        return;
      }

      if (operation.userId !== user.id) {
        throw new Error("The saved operation belongs to another account.");
      }

      setDeletionOperation(operation);
      setDeletionStatus("unverified");
      status = await checkAccountDeletionStatus(operation);
      setDeletionStatus(status);

      if (status === "completed") {
        await finalizeAccountDeletion(operation);
      } else {
        setAccountError(
          "Usuwanie oczekuje na zakończenie. Sprawdź status przed ponowieniem próby.",
        );
      }
    } catch {
      if (status === "completed") {
        setDeletionStatus("completed");
        setAccountError(
          "Usunięcie zostało potwierdzone, ale lokalne wylogowanie nie powiodło się. Sprawdź status ponownie.",
        );
      } else {
        setDeletionStatus("unverified");
        setAccountError(
          "Nie udało się potwierdzić statusu. Możesz spróbować ponownie później.",
        );
      }
    } finally {
      accountActionLock.current = false;
      setAccountAction(null);
    }
  }

  return (
    <>
      <ScreenHeader title="Profil" />

      <View style={styles.content}>
        {/* Dane użytkownika */}
        <View style={styles.card}>
          <View style={styles.userRow}>
            <View style={styles.avatar}>
              <User size={22} color={COLORS.green} />
            </View>

            <View style={styles.userInfo}>
              <AppText style={styles.eyebrow}>Twoje imię</AppText>
              <AppText style={styles.userName} numberOfLines={1}>
                {state.profile.name || "Nie podano"}
              </AppText>
            </View>
          </View>

          <View style={styles.nameForm}>
            <AppTextInput
              value={nameDraft}
              onChangeText={setNameDraft}
              placeholder="Wpisz imię"
              placeholderTextColor={COLORS.muted}
              style={styles.nameInput}
              accessibilityLabel="Imię"
              returnKeyType="done"
              onSubmitEditing={handleSaveName}
            />

            <Pressable
              onPress={handleSaveName}
              style={({ pressed }) => [
                styles.saveButton,
                pressed && styles.pressed,
              ]}
            >
              <AppText style={styles.saveButtonText}>Zapisz</AppText>
            </Pressable>
          </View>
        </View>

        {/* Harmonogram */}
        <View>
          <AppText style={styles.sectionTitle}>
            Twój harmonogram sprzątania
          </AppText>
          {householdName ? (
            <AppText
              style={styles.householdName}
              numberOfLines={1}
              ellipsizeMode="tail"
            >
              {householdName}
            </AppText>
          ) : null}

          <View style={styles.card}>
            <AppText style={styles.description}>
              {timeBudgetLabel(state.home.timeBudget)} ·{" "}
              {dayPartsLabel(state.home.dayParts)}
            </AppText>

            <AppText style={styles.description}>
              Pomieszczenia: {state.home.places.length || "brak"} · Urządzenia:{" "}
              {state.home.appliances.length || "brak"}
            </AppText>

            <Pressable
              onPress={startPlanEditing}
              style={({ pressed }) => [
                styles.editPlanButton,
                pressed && styles.pressed,
              ]}
            >
              <AppText style={styles.editPlanText}>Edytuj plan</AppText>
            </Pressable>
          </View>
        </View>

        {/* Powiadomienia */}
        <View>
          <AppText style={styles.sectionTitle}>Powiadomienia</AppText>

          <View style={styles.card}>
            {notificationOptions.map(([key, label]) => (
              <View key={key} style={styles.notificationRow}>
                <AppText style={styles.notificationLabel}>{label}</AppText>

                <Switch
                  value={notifications[key]}
                  onValueChange={(next) =>
                    updateProfile({
                      notifications: {
                        ...notifications,
                        [key]: next,
                      },
                    })
                  }
                  trackColor={{
                    false: "#d8d4cc",
                    true: COLORS.lightGreen,
                  }}
                  thumbColor={notifications[key] ? COLORS.green : "#f4f3f0"}
                />
              </View>
            ))}
          </View>

          <View style={styles.notice}>
            <Info size={17} color={COLORS.green} />
            <AppText style={styles.noticeText}>
              Powiadomienia są na razie ustawieniami poglądowymi. Nie są
              wysyłane.
            </AppText>
          </View>
        </View>

        {/* Ulubione produkty */}
        <View>
          <AppText style={styles.sectionTitle}>Ulubione produkty</AppText>

          {favorites.length === 0 ? (
            <AppText style={styles.emptyText}>
              Brak ulubionych produktów.
            </AppText>
          ) : (
            <View style={styles.listCard}>
              {favorites.map((product) => (
                <Pressable
                  key={product.id}
                  onPress={() =>
                    navigate({
                      name: "product",
                      productId: product.id,
                    })
                  }
                  style={({ pressed }) => [
                    styles.listItem,
                    pressed && styles.pressed,
                  ]}
                >
                  <AppText style={styles.listItemText}>{product.name}</AppText>
                  <ChevronRight size={19} color={COLORS.muted} />
                </Pressable>
              ))}
            </View>
          )}
        </View>

        {/* Zapisane porady */}
        <View>
          <AppText style={styles.sectionTitle}>Zapisane porady</AppText>

          {savedTips.length === 0 ? (
            <AppText style={styles.emptyText}>
              Nie zapisano jeszcze żadnych porad.
            </AppText>
          ) : (
            <View style={styles.listCard}>
              {savedTips.map((tip) => (
                <Pressable
                  key={tip.id}
                  onPress={() => navigate({ name: "tip", tipId: tip.id })}
                  style={({ pressed }) => [
                    styles.listItem,
                    pressed && styles.pressed,
                  ]}
                >
                  <AppText style={styles.listItemText}>{tip.title}</AppText>
                  <ChevronRight size={19} color={COLORS.muted} />
                </Pressable>
              ))}
            </View>
          )}
        </View>

        {/* Informacje i konto */}
        <View style={styles.card}>
          <View style={styles.infoRow}>
            <Info size={19} color={COLORS.muted} />
            <AppText style={styles.infoText}>EcoMeans 0.1</AppText>
          </View>

          <Pressable
            onPress={() => navigate({ name: "privacy" })}
            style={({ pressed }) => [styles.menuRow, pressed && styles.pressed]}
          >
            <View style={styles.menuLabel}>
              <Shield size={19} color={COLORS.muted} />
              <AppText style={styles.infoText}>Polityka prywatności</AppText>
            </View>
            <ChevronRight size={19} color={COLORS.muted} />
          </Pressable>

          {householdId ? (
            <Pressable
              onPress={() => navigate({ name: "household" })}
              style={({ pressed }) => [
                styles.menuRow,
                pressed && styles.pressed,
              ]}
            >
              <View style={styles.menuLabel}>
                <Users size={19} color={COLORS.muted} />
                <AppText style={styles.infoText}>
                  Domownicy i zaproszenia
                </AppText>
              </View>
              <ChevronRight size={19} color={COLORS.muted} />
            </Pressable>
          ) : null}

          <Pressable
            onPress={() => {
              setConfirmDeleteAccount(false);
              setAccountError(null);
              setAccountOpen(true);
            }}
            style={({ pressed }) => [styles.menuRow, pressed && styles.pressed]}
          >
            <View style={styles.menuLabel}>
              <Bell size={19} color={COLORS.muted} />
              <AppText style={styles.infoText}>Zarządzanie kontem</AppText>
            </View>
            <ChevronRight size={19} color={COLORS.muted} />
          </Pressable>
        </View>
      </View>

      {/* Okno zarządzania kontem */}
      <Modal
        visible={accountOpen}
        transparent
        animationType="slide"
        onRequestClose={closeAccount}
      >
        <View style={styles.modalOverlay}>
          <Pressable
            style={StyleSheet.absoluteFill}
            onPress={closeAccount}
            disabled={accountAction !== null}
          />

          <View
            style={[
              styles.modalContent,
              { paddingBottom: Math.max(insets.bottom, 20) },
            ]}
          >
            <View style={styles.modalHandle} />

            <View style={styles.modalHeader}>
              <AppText style={styles.modalTitle}>Zarządzanie kontem</AppText>

              <Pressable
                onPress={closeAccount}
                disabled={accountAction !== null}
                hitSlop={10}
              >
                <AppText style={styles.closeText}>Zamknij</AppText>
              </Pressable>
            </View>

            <ScrollView
              style={styles.modalScroll}
              contentContainerStyle={styles.modalBody}
              showsVerticalScrollIndicator={false}
            >
              <AppText style={styles.modalDescription}>
                Zarządzaj dostępem do swojego konta. Usunięcie konta jest trwałe
                i nie można go cofnąć.
              </AppText>

              {accountError && (
                <AppText style={styles.accountError}>{accountError}</AppText>
              )}

              {deletionStatus && (
                <View style={styles.deletionStatusBox}>
                  <AppText style={styles.deletionStatusText}>
                    {deletionStatus === "completed"
                      ? "Usunięcie konta zostało potwierdzone."
                      : deletionStatus === "pending"
                        ? "Usuwanie konta oczekuje na zakończenie."
                        : accountAction === "deleteAccount"
                          ? "Usuwanie konta..."
                          : accountAction === "checkDeletion"
                            ? "Sprawdzanie statusu..."
                            : "Nie udało się potwierdzić wyniku usuwania konta. Sprawdź status przed ponowieniem."}
                  </AppText>
                  {deletionStatus === "completed" ? (
                    accountError ? (
                      <Pressable
                        onPress={() => void handleCheckDeletionStatus()}
                        disabled={accountAction !== null}
                        style={styles.deletionStatusButton}
                      >
                        <AppText style={styles.deletionStatusButtonText}>
                          {accountAction === "checkDeletion"
                            ? "Sprawdzanie..."
                            : "Ponów finalizację"}
                        </AppText>
                      </Pressable>
                    ) : null
                  ) : deletionOperation ? (
                    <View style={styles.deletionStatusActions}>
                      <Pressable
                        onPress={() => void handleCheckDeletionStatus()}
                        disabled={accountAction !== null}
                        style={styles.deletionStatusButton}
                      >
                        <AppText style={styles.deletionStatusButtonText}>
                          {accountAction === "checkDeletion"
                            ? "Sprawdzanie..."
                            : "Sprawdź status"}
                        </AppText>
                      </Pressable>
                      {deletionStatus === "pending" ||
                      deletionStatus === "unverified" ? (
                        <Pressable
                          onPress={() => void handleDeleteAccount()}
                          disabled={accountAction !== null}
                          style={styles.deletionStatusButton}
                        >
                          <AppText style={styles.deletionStatusButtonText}>
                            {accountAction === "deleteAccount"
                              ? "Ponawianie..."
                              : "Ponów usuwanie"}
                          </AppText>
                        </Pressable>
                      ) : null}
                    </View>
                  ) : null}
                </View>
              )}

              <View style={styles.accountActions}>
                <Pressable
                  onPress={() => void handleSignOut()}
                  disabled={accountAction !== null}
                  accessibilityRole="button"
                  accessibilityState={{
                    disabled: accountAction !== null,
                  }}
                  style={({ pressed }) => [
                    styles.accountButton,
                    styles.signOutButton,
                    accountAction !== null && styles.disabledButton,
                    pressed && styles.pressed,
                  ]}
                >
                  <LogOut size={18} color={COLORS.green} />
                  <AppText style={styles.signOutButtonText}>
                    {accountAction === "signOut"
                      ? "Wylogowywanie..."
                      : "Wyloguj się"}
                  </AppText>
                </Pressable>

                {deletionStatus === "completed" ||
                deletionOperation ? null : confirmDeleteAccount ? (
                  <>
                    <AppText style={styles.warningText}>
                      Usuniemy konto i profil. Gospodarstwo oraz jego dane
                      pozostaną dla pozostałych członków; jeśli jesteś ostatnim
                      członkiem, usuniemy również gospodarstwo i powiązane dane.
                    </AppText>

                    <Pressable
                      onPress={() => void handleDeleteAccount()}
                      disabled={accountAction !== null}
                      accessibilityRole="button"
                      accessibilityState={{
                        disabled: accountAction !== null,
                      }}
                      style={({ pressed }) => [
                        styles.accountButton,
                        styles.deleteButtonConfirm,
                        accountAction !== null && styles.disabledButton,
                        pressed && styles.pressed,
                      ]}
                    >
                      <Trash2 size={18} color={COLORS.white} />
                      <AppText style={styles.deleteButtonConfirmText}>
                        {accountAction === "deleteAccount"
                          ? "Usuwanie konta..."
                          : "Usuń konto trwale"}
                      </AppText>
                    </Pressable>

                    <Pressable
                      onPress={() => setConfirmDeleteAccount(false)}
                      disabled={accountAction !== null}
                      style={({ pressed }) => [
                        styles.cancelDeleteButton,
                        pressed && styles.pressed,
                      ]}
                    >
                      <AppText style={styles.cancelDeleteButtonText}>
                        Anuluj
                      </AppText>
                    </Pressable>
                  </>
                ) : (
                  <Pressable
                    onPress={() => {
                      setConfirmDeleteAccount(true);
                      setAccountError(null);
                    }}
                    disabled={accountAction !== null}
                    accessibilityRole="button"
                    style={({ pressed }) => [
                      styles.accountButton,
                      styles.deleteButton,
                      pressed && styles.pressed,
                    ]}
                  >
                    <Trash2 size={18} color={COLORS.danger} />
                    <AppText style={styles.deleteButtonText}>
                      Usuń konto
                    </AppText>
                  </Pressable>
                )}
              </View>
            </ScrollView>
          </View>
        </View>
      </Modal>
    </>
  );
}

const styles = StyleSheet.create({
  content: {
    paddingHorizontal: 20,
    paddingTop: 8,
    paddingBottom: 32,
    gap: 24,
  },
  card: {
    backgroundColor: COLORS.white,
    borderRadius: 24,
    padding: 18,
    gap: 12,
    elevation: 1,
  },
  userRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
  },
  avatar: {
    width: 48,
    height: 48,
    borderRadius: 24,
    backgroundColor: COLORS.lightGreen,
    alignItems: "center",
    justifyContent: "center",
  },
  userInfo: {
    flex: 1,
  },
  eyebrow: {
    color: COLORS.muted,
    fontSize: 12,
    fontFamily: "SenBold",
  },
  userName: {
    color: COLORS.text,
    fontSize: 16,
    fontFamily: "SenBold",
    marginTop: 2,
  },
  nameForm: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    marginTop: 4,
  },
  nameInput: {
    flex: 1,
    minWidth: 0,
    backgroundColor: "#f7f5f0",
    borderWidth: 1,
    borderColor: COLORS.border,
    borderRadius: 16,
    paddingHorizontal: 14,
    paddingVertical: 12,
    color: COLORS.text,
    fontSize: 14,
    fontFamily: "Sen",
  },
  saveButton: {
    backgroundColor: COLORS.green,
    borderRadius: 16,
    paddingHorizontal: 17,
    paddingVertical: 14,
  },
  saveButtonText: {
    color: COLORS.white,
    fontSize: 14,
    fontFamily: "SenBold",
  },
  sectionTitle: {
    color: COLORS.text,
    fontSize: 17,
    fontFamily: "SenBold",
    marginBottom: 10,
  },
  householdName: {
    color: COLORS.green,
    fontSize: 15,
    fontFamily: "SenBold",
    marginTop: -4,
    marginBottom: 10,
  },
  description: {
    color: COLORS.muted,
    fontSize: 13,
    lineHeight: 20,
  },
  editPlanButton: {
    backgroundColor: COLORS.lightGreen,
    borderRadius: 16,
    paddingVertical: 13,
    alignItems: "center",
    marginTop: 4,
  },
  editPlanText: {
    color: COLORS.green,
    fontSize: 14,
    fontFamily: "SenBold",
  },
  notificationRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 12,
    paddingVertical: 7,
  },
  notificationLabel: {
    flex: 1,
    color: COLORS.text,
    fontSize: 14,
    fontFamily: "SenBold",
  },
  notice: {
    flexDirection: "row",
    alignItems: "flex-start",
    gap: 9,
    marginTop: 10,
    paddingHorizontal: 4,
  },
  noticeText: {
    flex: 1,
    color: COLORS.muted,
    fontSize: 12,
    lineHeight: 18,
  },
  emptyText: {
    color: COLORS.muted,
    fontSize: 13,
    paddingVertical: 8,
  },
  listCard: {
    backgroundColor: COLORS.white,
    borderRadius: 22,
    paddingHorizontal: 16,
    elevation: 1,
  },
  listItem: {
    minHeight: 54,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 12,
    paddingVertical: 13,
    borderBottomWidth: 1,
    borderBottomColor: "#f0ece5",
  },
  listItemText: {
    flex: 1,
    color: COLORS.text,
    fontSize: 14,
    fontFamily: "SenBold",
  },
  infoRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    paddingBottom: 14,
    borderBottomWidth: 1,
    borderBottomColor: COLORS.border,
  },
  infoText: {
    color: COLORS.text,
    fontSize: 14,
    fontFamily: "SenBold",
  },
  menuRow: {
    minHeight: 52,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    borderBottomWidth: 1,
    borderBottomColor: COLORS.border,
  },
  menuLabel: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
  },
  pressed: {
    opacity: 0.7,
  },
  modalOverlay: {
    flex: 1,
    justifyContent: "flex-end",
    backgroundColor: "rgba(0,0,0,0.35)",
  },
  modalContent: {
    maxHeight: "90%",
    backgroundColor: COLORS.cream,
    borderTopLeftRadius: 28,
    borderTopRightRadius: 28,
    paddingHorizontal: 22,
    paddingTop: 12,
    gap: 16,
  },
  modalScroll: {
    flexShrink: 1,
  },
  modalBody: {
    gap: 18,
    paddingBottom: 8,
  },
  modalHandle: {
    alignSelf: "center",
    width: 42,
    height: 5,
    borderRadius: 3,
    backgroundColor: "#c9c0b2",
    marginBottom: 4,
  },
  modalHeader: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 12,
  },
  modalTitle: {
    color: COLORS.text,
    fontSize: 19,
    fontFamily: "SenBold",
  },
  closeText: {
    color: COLORS.green,
    fontSize: 13,
    fontFamily: "SenBold",
  },
  modalDescription: {
    color: COLORS.text,
    fontSize: 14,
    lineHeight: 22,
  },
  warningText: {
    color: COLORS.danger,
    fontSize: 13,
    lineHeight: 20,
    fontFamily: "SenBold",
  },
  accountError: {
    color: COLORS.danger,
    fontSize: 13,
    lineHeight: 20,
    fontFamily: "SenBold",
  },
  deletionStatusBox: {
    backgroundColor: COLORS.lightGreen,
    borderRadius: 16,
    padding: 14,
    gap: 8,
  },
  deletionStatusText: {
    color: COLORS.text,
    fontSize: 13,
    lineHeight: 20,
    fontFamily: "SenBold",
  },
  deletionStatusActions: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 14,
  },
  deletionStatusButton: {
    alignSelf: "flex-start",
    paddingVertical: 4,
  },
  deletionStatusButtonText: {
    color: COLORS.green,
    fontSize: 13,
    fontFamily: "SenBold",
  },
  accountActions: {
    gap: 10,
  },
  accountButton: {
    minHeight: 50,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 9,
    borderRadius: 16,
    paddingHorizontal: 12,
  },
  signOutButton: {
    backgroundColor: COLORS.lightGreen,
  },
  signOutButtonText: {
    color: COLORS.green,
    fontSize: 14,
    fontFamily: "SenBold",
  },
  deleteButton: {
    backgroundColor: COLORS.dangerLight,
  },
  deleteButtonText: {
    color: COLORS.danger,
    fontSize: 14,
    fontFamily: "SenBold",
  },
  deleteButtonConfirm: {
    backgroundColor: COLORS.danger,
  },
  deleteButtonConfirmText: {
    color: COLORS.white,
    fontSize: 14,
    fontFamily: "SenBold",
  },
  cancelDeleteButton: {
    minHeight: 44,
    alignItems: "center",
    justifyContent: "center",
  },
  cancelDeleteButtonText: {
    color: COLORS.muted,
    fontSize: 14,
    fontFamily: "SenBold",
  },
  disabledButton: {
    opacity: 0.6,
  },
});
