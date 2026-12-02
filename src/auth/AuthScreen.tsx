import { useCallback, useEffect, useRef, useState } from "react";
import {
  Image,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  View,
} from "react-native";
import { AppText } from "@/components/ui/AppText";
import { AppTextInput } from "@/components/ui/AppTextInput";
import * as Linking from "expo-linking";
import * as WebBrowser from "expo-web-browser";
import { Eye, EyeOff } from "lucide-react-native";
import { exchangeCodeForSessionOnce, supabase } from "@/lib/supabase";
import { SafeAreaView } from "react-native-safe-area-context";
import {
  checkAccountDeletionStatus,
  clearAccountDeletionOperation,
  clearAccountDeletionRecoveryHint,
  loadAccountDeletionOperation,
  loadAccountDeletionRecoveryHints,
  type AccountDeletionOperation,
  type AccountDeletionStatus,
  type AccountDeletionRecoveryHint,
} from "@/lib/accountDeletion";

WebBrowser.maybeCompleteAuthSession();

const EMAIL_AUTH_CALLBACK_SCHEME = "ecomeansmobile";

function createEmailAuthCallbackUrl(queryParams?: Record<string, string>) {
  return Linking.createURL("auth/callback", {
    scheme: EMAIL_AUTH_CALLBACK_SCHEME,
    queryParams,
  });
}

interface AuthScreenProps {
  onAuthenticated: () => void;
  onBack: () => void;
}

export function AuthScreen({ onAuthenticated, onBack }: AuthScreenProps) {
  const [mode, setMode] = useState<"login" | "register">("login");
  const [forgotPassword, setForgotPassword] = useState(false);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [showConfirmPassword, setShowConfirmPassword] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [deletionOperation, setDeletionOperation] =
    useState<AccountDeletionOperation | null>(null);
  const [deletionStatus, setDeletionStatus] = useState<
    AccountDeletionStatus | "unverified" | null
  >(null);
  const [deletionRecoveryHints, setDeletionRecoveryHints] = useState<
    AccountDeletionRecoveryHint[]
  >([]);
  const [deletionRecoveryUserId, setDeletionRecoveryUserId] = useState<
    string | null
  >(null);
  const [deletionRecoveryError, setDeletionRecoveryError] = useState("");
  const [checkingDeletionStatus, setCheckingDeletionStatus] = useState(false);
  const googleSignInInProgress = useRef(false);
  const matchingDeletionHint = deletionRecoveryHints.find(
    (hint) => hint.email === email.trim().toLowerCase(),
  );
  const showDeletionRecovery =
    matchingDeletionHint?.userId === deletionRecoveryUserId;

  const clearConfirmedDeletion = useCallback(
    async (operation: AccountDeletionOperation) => {
      setCheckingDeletionStatus(true);
      setDeletionRecoveryError("");
      try {
        await clearAccountDeletionRecoveryHint(operation.userId);
        await clearAccountDeletionOperation(operation.userId);
        setDeletionOperation(null);
        setDeletionStatus(null);
        setDeletionRecoveryUserId(null);
        setDeletionRecoveryHints((hints) =>
          hints.filter((hint) => hint.userId !== operation.userId),
        );
      } catch {
        setDeletionStatus("completed");
        setDeletionRecoveryError(
          "Usunięcie jest potwierdzone, ale nie udało się wyczyścić lokalnych danych odzyskiwania. Sprawdź status ponownie.",
        );
      } finally {
        setCheckingDeletionStatus(false);
      }
    },
    [],
  );

  useEffect(() => {
    let active = true;

    async function loadRecoveryHint() {
      try {
        const hints = await loadAccountDeletionRecoveryHints();
        if (active) setDeletionRecoveryHints(hints);
      } catch {
        console.error(
          "Nie udało się odczytać lokalnych danych odzyskiwania konta.",
        );
        if (active) setDeletionRecoveryHints([]);
      }
    }

    void loadRecoveryHint();
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    let active = true;

    if (!matchingDeletionHint) {
      return () => {
        active = false;
      };
    }
    const hint = matchingDeletionHint;

    async function restoreMatchingDeletionStatus() {
      try {
        const operation = await loadAccountDeletionOperation(hint.userId);
        if (!active) return;

        setDeletionRecoveryUserId(hint.userId);
        setDeletionRecoveryError("");
        setCheckingDeletionStatus(true);
        if (!operation) {
          throw new Error("Stored operation not found.");
        }

        setDeletionOperation(operation);
        setDeletionStatus("unverified");
        const status = await checkAccountDeletionStatus(operation);
        if (!active) return;
        setDeletionStatus(status);
        if (status === "completed") {
          await clearConfirmedDeletion(operation);
        }
      } catch {
        if (active) {
          console.error("Nie udało się wznowić sprawdzania usunięcia konta.");
          setDeletionRecoveryUserId(hint.userId);
          setDeletionStatus("unverified");
          setDeletionRecoveryError(
            "Nie udało się potwierdzić operacji dla tego konta. Możesz ponowić sprawdzenie.",
          );
        }
      } finally {
        if (active) setCheckingDeletionStatus(false);
      }
    }

    void restoreMatchingDeletionStatus();
    return () => {
      active = false;
    };
  }, [matchingDeletionHint, clearConfirmedDeletion]);

  async function handleCheckDeletionStatus() {
    if (!deletionOperation) return;

    setCheckingDeletionStatus(true);
    setDeletionRecoveryError("");
    setDeletionStatus("unverified");
    try {
      const status = await checkAccountDeletionStatus(deletionOperation);
      setDeletionStatus(status);
      if (status === "completed") {
        await clearConfirmedDeletion(deletionOperation);
      }
    } catch {
      setDeletionStatus("unverified");
      setDeletionRecoveryError(
        "Nie udało się potwierdzić statusu. Sprawdź ponownie później.",
      );
    } finally {
      setCheckingDeletionStatus(false);
    }
  }

  async function handleSubmit() {
    if (!email.trim()) {
      setError("Wpisz adres e-mail.");
      return;
    }

    if (!forgotPassword && !password) {
      setError("Wpisz hasło.");
      return;
    }

    if (!forgotPassword && mode === "register" && password.length < 6) {
      setError("Hasło musi mieć co najmniej 6 znaków.");
      return;
    }

    if (
      !forgotPassword &&
      mode === "register" &&
      password !== confirmPassword
    ) {
      setError("Hasła muszą być takie same.");
      return;
    }

    setError("");
    setMessage("");
    setLoading(true);

    try {
      if (forgotPassword) {
        const redirectTo = createEmailAuthCallbackUrl({
          type: "recovery",
        });

        const { error } = await supabase.auth.resetPasswordForEmail(
          email.trim(),
          { redirectTo },
        );

        if (error) throw error;

        setMessage(
          "Jeśli konto jest powiązane z tym adresem, otrzymasz wiadomość z linkiem do ustawienia nowego hasła.",
        );
        return;
      }

      if (mode === "register") {
        const emailRedirectTo = createEmailAuthCallbackUrl();
        console.log("[EcoMeans] Email confirmation redirect:", emailRedirectTo);
        const { data, error } = await supabase.auth.signUp({
          email: email.trim(),
          password,
          options: {
            emailRedirectTo,
          },
        });

        if (error) throw error;

        if (data.session) {
          onAuthenticated();
        } else {
          setMessage(
            "Konto zostało utworzone. Sprawdź swoją skrzynkę e-mail i potwierdź adres.",
          );
        }
      } else {
        const { error } = await supabase.auth.signInWithPassword({
          email: email.trim(),
          password,
        });

        if (error) throw error;

        onAuthenticated();
      }
    } catch (err) {
      const errorMessage = err instanceof Error ? err.message : "";

      const errorCode =
        typeof err === "object" && err !== null && "code" in err
          ? String(err.code)
          : "";

      if (
        errorCode === "invalid_credentials" ||
        errorMessage.toLowerCase() === "invalid login credentials"
      ) {
        setError(
          "Nieprawidłowy adres e-mail lub hasło. Sprawdź dane i spróbuj ponownie.",
        );
      } else {
        setError(errorMessage || "Wystąpił błąd. Spróbuj ponownie.");
      }
    } finally {
      setLoading(false);
    }
  }

  async function handleGoogleSignIn() {
    if (loading || googleSignInInProgress.current) return;

    googleSignInInProgress.current = true;
    setError("");
    setMessage("");
    setLoading(true);

    try {
      const redirectTo = Linking.createURL("auth/callback");

      const { data, error } = await supabase.auth.signInWithOAuth({
        provider: "google",
        options: {
          redirectTo,
          skipBrowserRedirect: true,
        },
      });

      if (error) throw error;

      if (!data.url) {
        throw new Error();
      }

      if (!data.flowId) {
        throw new Error();
      }

      const result = await WebBrowser.openAuthSessionAsync(
        data.url,
        redirectTo,
      );

      if (result.type === "cancel" || result.type === "dismiss") {
        return;
      }

      if (result.type !== "success") {
        throw new Error();
      }

      const callbackUrl = new URL(result.url);
      const expectedCallbackUrl = new URL(redirectTo);

      if (
        callbackUrl.protocol !== expectedCallbackUrl.protocol ||
        callbackUrl.host !== expectedCallbackUrl.host ||
        callbackUrl.pathname !== expectedCallbackUrl.pathname ||
        callbackUrl.username ||
        callbackUrl.password
      ) {
        throw new Error();
      }

      const oauthError =
        callbackUrl.searchParams.get("error") ||
        callbackUrl.searchParams.get("error_description");

      if (oauthError) {
        throw new Error();
      }

      const code = callbackUrl.searchParams.get("code");
      const callbackFlowId = callbackUrl.searchParams.get("sb_flow_id");

      if (!code || (callbackFlowId && callbackFlowId !== data.flowId)) {
        throw new Error();
      }

      const { error: exchangeError } = await exchangeCodeForSessionOnce(
        code,
        data.flowId,
      );

      if (exchangeError) throw exchangeError;

      onAuthenticated();
    } catch {
      setError("Nie udało się zalogować przez Google. Spróbuj ponownie.");
    } finally {
      googleSignInInProgress.current = false;
      setLoading(false);
    }
  }

  function changeMode(nextMode: "login" | "register") {
    setMode(nextMode);
    setConfirmPassword("");
    setShowPassword(false);
    setShowConfirmPassword(false);
    setError("");
    setMessage("");
  }

  return (
    <SafeAreaView style={styles.safeArea} edges={["top", "bottom"]}>
      <KeyboardAvoidingView
        style={styles.flex}
        behavior={Platform.OS === "ios" ? "padding" : "height"}
        keyboardVerticalOffset={0}
      >
        <ScrollView
          contentContainerStyle={styles.scrollContent}
          keyboardShouldPersistTaps="handled"
          keyboardDismissMode={
            Platform.OS === "ios" ? "interactive" : "on-drag"
          }
          automaticallyAdjustKeyboardInsets={Platform.OS === "ios"}
        >
          <View style={styles.container}>
            <Pressable onPress={onBack} style={styles.backButton}>
              <AppText style={styles.backText}>← Wróć</AppText>
            </Pressable>

            <View style={styles.header}>
              <Image
                source={require("../../assets/images/logo-ecomeans-zielone.png")}
                style={styles.logo}
                resizeMode="contain"
                accessibilityLabel="EcoMeans"
              />

              <AppText style={styles.heading}>
                {forgotPassword
                  ? "Odzyskaj dostęp"
                  : mode === "login"
                    ? "Witaj ponownie!"
                    : "Dołącz do EcoMeans"}
              </AppText>

              <AppText style={styles.subtitle}>
                {forgotPassword
                  ? "Podaj adres e-mail powiązany z Twoim kontem."
                  : mode === "login"
                    ? "Zaloguj się do swojego domu."
                    : "Utwórz konto i zadbaj o dom po swojemu."}
              </AppText>
            </View>

            {!forgotPassword ? (
              <View style={styles.tabs}>
                <Pressable
                  onPress={() => changeMode("login")}
                  style={[styles.tab, mode === "login" && styles.activeTab]}
                >
                  <AppText
                    style={[
                      styles.tabText,
                      mode === "login" && styles.activeTabText,
                    ]}
                  >
                    Logowanie
                  </AppText>
                </Pressable>

                <Pressable
                  onPress={() => changeMode("register")}
                  style={[styles.tab, mode === "register" && styles.activeTab]}
                >
                  <AppText
                    style={[
                      styles.tabText,
                      mode === "register" && styles.activeTabText,
                    ]}
                  >
                    Rejestracja
                  </AppText>
                </Pressable>
              </View>
            ) : null}

            <View style={styles.form}>
              <View style={styles.field}>
                <AppText style={styles.label}>Adres e-mail</AppText>
                <AppTextInput
                  value={email}
                  onChangeText={setEmail}
                  keyboardType="email-address"
                  autoCapitalize="none"
                  autoCorrect={false}
                  autoComplete="email"
                  textContentType="emailAddress"
                  editable={!loading}
                  placeholder="np. imie@email.com"
                  placeholderTextColor="#999184"
                  style={styles.input}
                />
              </View>

              {!forgotPassword ? (
                <>
                  <View style={styles.field}>
                    <AppText style={styles.label}>Hasło</AppText>
                    <View style={styles.passwordInputContainer}>
                      <AppTextInput
                        value={password}
                        onChangeText={setPassword}
                        secureTextEntry={!showPassword}
                        autoCapitalize="none"
                        autoComplete={
                          mode === "login"
                            ? "current-password"
                            : "new-password"
                        }
                        textContentType={
                          mode === "login" ? "password" : "newPassword"
                        }
                        editable={!loading}
                        placeholder="Minimum 6 znaków"
                        placeholderTextColor="#999184"
                        style={[styles.input, styles.passwordInput]}
                      />
                      <Pressable
                        onPress={() => setShowPassword((visible) => !visible)}
                        disabled={loading}
                        accessibilityRole="button"
                        accessibilityLabel={
                          showPassword ? "Ukryj hasło" : "Pokaż hasło"
                        }
                        style={styles.passwordToggle}
                      >
                        {showPassword ? (
                          <EyeOff size={20} color="#4e4d4d" />
                        ) : (
                          <Eye size={20} color="#4e4d4d" />
                        )}
                      </Pressable>
                    </View>

                    {mode === "login" ? (
                      <Pressable
                        onPress={() => {
                          setForgotPassword(true);
                          setError("");
                          setMessage("");
                          setPassword("");
                          setShowPassword(false);
                        }}
                        disabled={loading}
                        style={{ alignSelf: "flex-end", paddingVertical: 4 }}
                      >
                        <AppText
                          style={{
                            color: "#3b742f",
                            fontSize: 13,
                          }}
                        >
                          Nie pamiętasz hasła?
                        </AppText>
                      </Pressable>
                    ) : null}
                  </View>

                  {mode === "register" ? (
                    <View style={styles.field}>
                      <AppText style={styles.label}>Powtórz hasło</AppText>
                      <View style={styles.passwordInputContainer}>
                        <AppTextInput
                          value={confirmPassword}
                          onChangeText={setConfirmPassword}
                          secureTextEntry={!showConfirmPassword}
                          autoCapitalize="none"
                          autoComplete="new-password"
                          textContentType="newPassword"
                          editable={!loading}
                          placeholder="Powtórz hasło"
                          placeholderTextColor="#999184"
                          style={[styles.input, styles.passwordInput]}
                        />
                        <Pressable
                          onPress={() =>
                            setShowConfirmPassword((visible) => !visible)
                          }
                          disabled={loading}
                          accessibilityRole="button"
                          accessibilityLabel={
                            showConfirmPassword
                              ? "Ukryj powtórzone hasło"
                              : "Pokaż powtórzone hasło"
                          }
                          style={styles.passwordToggle}
                        >
                          {showConfirmPassword ? (
                            <EyeOff size={20} color="#4e4d4d" />
                          ) : (
                            <Eye size={20} color="#4e4d4d" />
                          )}
                        </Pressable>
                      </View>
                    </View>
                  ) : null}
                </>
              ) : null}

              {error ? (
                <View style={styles.errorBox}>
                  <AppText style={styles.errorText}>{error}</AppText>
                </View>
              ) : null}

              {message ? (
                <View style={styles.messageBox}>
                  <AppText style={styles.messageText}>{message}</AppText>
                </View>
              ) : null}

              {showDeletionRecovery &&
              (deletionOperation || deletionStatus || deletionRecoveryError) ? (
                <View style={styles.messageBox}>
                  <AppText style={styles.messageText}>
                    {deletionStatus === "completed"
                      ? "Usunięcie konta zostało potwierdzone."
                      : deletionStatus === "pending"
                        ? "Usuwanie konta oczekuje na zakończenie."
                        : "Nie można potwierdzić wyniku usuwania konta."}
                  </AppText>
                  {deletionRecoveryError ? (
                    <AppText style={styles.messageText}>
                      {deletionRecoveryError}
                    </AppText>
                  ) : null}
                  {deletionOperation &&
                  (deletionStatus !== "completed" ||
                    Boolean(deletionRecoveryError)) ? (
                    <Pressable
                      onPress={() => void handleCheckDeletionStatus()}
                      disabled={checkingDeletionStatus}
                      style={styles.deletionStatusButton}
                    >
                      <AppText style={styles.deletionStatusButtonText}>
                        {checkingDeletionStatus
                          ? "Sprawdzanie..."
                          : "Sprawdź status usuwania"}
                      </AppText>
                    </Pressable>
                  ) : null}
                </View>
              ) : null}

              <Pressable
                onPress={handleSubmit}
                disabled={loading}
                style={({ pressed }) => [
                  styles.submitButton,
                  pressed && !loading && styles.submitButtonPressed,
                  loading && styles.disabledButton,
                ]}
              >
                <AppText style={styles.submitButtonText}>
                  {loading
                    ? "Chwileczkę..."
                    : forgotPassword
                      ? "Wyślij link do zmiany hasła"
                      : mode === "login"
                        ? "Zaloguj się"
                        : "Utwórz konto"}
                </AppText>
              </Pressable>

              {!forgotPassword ? (
                <>
                  <View style={styles.divider}>
                    <View style={styles.dividerLine} />
                    <AppText style={styles.dividerText}>lub</AppText>
                    <View style={styles.dividerLine} />
                  </View>

                  <Pressable
                    onPress={handleGoogleSignIn}
                    disabled={loading}
                    style={({ pressed }) => [
                      styles.googleButton,
                      pressed && !loading && styles.googleButtonPressed,
                      loading && styles.disabledButton,
                    ]}
                  >
                    <Image
                      source={require("../../assets/images/google-g-logo.png")}
                      style={styles.googleLogo}
                      resizeMode="contain"
                      accessibilityLabel="Google"
                    />
                    <AppText style={styles.googleButtonText}>
                      Kontynuuj z Google
                    </AppText>
                  </Pressable>
                </>
              ) : null}
            </View>
          </View>
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safeArea: {
    flex: 1,
    backgroundColor: "#f5e6ce",
  },
  flex: {
    flex: 1,
  },
  scrollContent: {
    flexGrow: 1,
    justifyContent: "center",
    paddingHorizontal: 22,
    paddingTop: 8,
    paddingBottom: 16,
  },
  container: {
    width: "100%",
    maxWidth: 420,
    alignSelf: "center",
  },
  backButton: {
    alignSelf: "flex-start",
    marginBottom: 14,
    paddingVertical: 5,
  },
  backText: {
    color: "#3b742f",
    fontSize: 14,
  },
  header: {
    alignItems: "center",
    marginBottom: 18,
  },
  logo: {
    width: 140,
    height: 72,
    marginBottom: 10,
  },
  heading: {
    color: "#3b742f",
    fontSize: 27,
    textAlign: "center",
    marginBottom: 5,
  },
  subtitle: {
    color: "#4e4d4d",
    fontSize: 13,
    textAlign: "center",
  },
  tabs: {
    flexDirection: "row",
    backgroundColor: "rgba(255,255,255,0.6)",
    borderRadius: 14,
    padding: 3,
    marginBottom: 14,
  },
  tab: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    paddingVertical: 10,
    borderRadius: 11,
  },
  activeTab: {
    backgroundColor: "#3b742f",
  },
  tabText: {
    color: "#4e4d4d",
    fontSize: 14,
  },
  activeTabText: {
    color: "#ffffff",
  },
  form: {
    backgroundColor: "rgba(255,255,255,0.8)",
    borderRadius: 22,
    padding: 16,
    gap: 12,
  },
  field: {
    gap: 6,
  },
  input: {
    backgroundColor: "#ffffff",
    borderWidth: 1,
    borderColor: "#d9d0bd",
    borderRadius: 12,
    paddingHorizontal: 14,
    paddingVertical: 11,
    color: "#4e4d4d",
    fontSize: 14,
    fontFamily: "Sen",
  },
  passwordInputContainer: {
    position: "relative",
  },
  passwordInput: {
    paddingRight: 48,
  },
  passwordToggle: {
    position: "absolute",
    right: 4,
    top: 0,
    bottom: 0,
    width: 44,
    alignItems: "center",
    justifyContent: "center",
  },
  label: {
    color: "#4e4d4d",
    fontSize: 14,
  },
  errorBox: {
    backgroundColor: "#fef2f2",
    borderRadius: 12,
    padding: 12,
  },
  errorText: {
    color: "#b91c1c",
    fontSize: 13,
  },
  messageBox: {
    backgroundColor: "#f0fdf4",
    borderRadius: 12,
    padding: 12,
  },
  messageText: {
    color: "#166534",
    fontSize: 13,
  },
  deletionStatusButton: {
    alignSelf: "flex-start",
    paddingTop: 10,
  },
  deletionStatusButtonText: {
    color: "#3b742f",
    fontSize: 13,
    fontFamily: "SenBold",
  },
  submitButton: {
    backgroundColor: "#3b742f",
    borderRadius: 15,
    paddingHorizontal: 20,
    paddingVertical: 13,
    alignItems: "center",
    justifyContent: "center",
  },
  divider: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
  },
  googleButton: {
    backgroundColor: "#ffffff",
    borderWidth: 1,
    borderColor: "#747775",
    borderRadius: 15,
    paddingHorizontal: 20,
    paddingVertical: 12,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 10,
  },
  submitButtonPressed: {
    backgroundColor: "#315f27",
    transform: [{ scale: 0.98 }],
  },
  disabledButton: {
    opacity: 0.6,
  },
  submitButtonText: {
    color: "#ffffff",
    fontSize: 16,
  },
  dividerLine: {
    flex: 1,
    height: 1,
    backgroundColor: "#d9d0bd",
  },
  dividerText: {
    color: "#999184",
    fontSize: 13,
  },
  googleButtonPressed: {
    backgroundColor: "#f5f1e9",
    transform: [{ scale: 0.98 }],
  },
  googleLogo: {
    width: 24,
    height: 24,
  },
  googleButtonText: {
    color: "#1f1f1f",
    fontSize: 15,
  },
});
