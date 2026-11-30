import { useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Image,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  TextInput,
  View,
  type ScrollViewInstance,
} from 'react-native';
import { Camera, ImagePlus, Send, Sparkles, X } from 'lucide-react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { AppText } from '@/components/ui/AppText';
import { ScreenHeader } from '@/components/layout/ScreenHeader';
import {
  askCleaningAssistant,
  type AssistantRole,
} from '@/lib/cleaningAssistant';
import { useNavigation } from '@/store/NavigationContext';
import { fontFamilies } from '@/theme/typography';

const COLORS = {
  background: '#f5e6ce',
  green: '#3b742f',
  dark: '#4e4d4d',
  muted: '#77766f',
  white: '#ffffff',
  lightGreen: '#e8f0e2',
  border: '#e8e1d5',
  error: '#9b2c25',
};

const MAX_IMAGE_BASE64_LENGTH = 2_200_000;
const IMAGE_MODULE_BUILD_REQUIRED =
  'Obsługa zdjęć wymaga nowego buildu aplikacji. Przebuduj i zainstaluj development build.';
const INITIAL_MESSAGE =
  'Cześć! Pomogę Ci znaleźć ogólny sposób na problem ze sprzątaniem. Opisz zabrudzenie albo dołącz zdjęcie. Nie mam jeszcze zatwierdzonej dokumentacji EcoMeans, więc nie potwierdzę składu, pH, dawkowania ani zastosowania konkretnego produktu.';

interface ChatMessage {
  id: string;
  role: AssistantRole;
  content: string;
  imageUri?: string;
}

interface PendingImage {
  uri: string;
  base64: string;
}

function createMessageId() {
  return `${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

function isMissingNativeModule(error: unknown) {
  return (
    error instanceof Error &&
    error.message.includes('Cannot find native module')
  );
}

export function AssistantScreen() {
  const { canGoBack, goBack, resetTo } = useNavigation();
  const [messages, setMessages] = useState<ChatMessage[]>([
    { id: 'welcome', role: 'assistant', content: INITIAL_MESSAGE },
  ]);
  const [draft, setDraft] = useState('');
  const [pendingImage, setPendingImage] = useState<PendingImage | null>(null);
  const [isPreparingImage, setIsPreparingImage] = useState(false);
  const [isSending, setIsSending] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const messageListRef = useRef<ScrollViewInstance | null>(null);

  const busy = isPreparingImage || isSending;

  const prepareImage = async (uri: string) => {
    setIsPreparingImage(true);
    setErrorMessage(null);

    try {
      const { ImageManipulator, SaveFormat } = await import(
        'expo-image-manipulator'
      );
      if (typeof ImageManipulator.manipulate !== 'function') {
        throw new Error('Cannot find native module ExpoImageManipulator');
      }

      const context = ImageManipulator.manipulate(uri, {
        maxWidth: 1280,
        maxHeight: 1280,
      });
      const image = await context.renderAsync();
      const result = await image.saveAsync({
        format: SaveFormat.JPEG,
        compress: 0.65,
        base64: true,
      });

      if (!result.base64) {
        throw new Error('Nie udało się przygotować zdjęcia.');
      }

      if (result.base64.length > MAX_IMAGE_BASE64_LENGTH) {
        setErrorMessage(
          'To zdjęcie jest zbyt duże do wysłania. Wybierz mniejsze lub zrób nowe.',
        );
        return;
      }

      setPendingImage({ uri: result.uri, base64: result.base64 });
    } catch (error) {
      if (isMissingNativeModule(error)) {
        setErrorMessage(IMAGE_MODULE_BUILD_REQUIRED);
      } else {
        console.error('Nie udało się przygotować zdjęcia do asystenta.', error);
        setErrorMessage('Nie udało się przygotować zdjęcia. Spróbuj ponownie.');
      }
    } finally {
      setIsPreparingImage(false);
    }
  };

  const chooseImage = async (source: 'camera' | 'library') => {
    setErrorMessage(null);

    try {
      const ImagePicker = await import('expo-image-picker');
      if (
        typeof ImagePicker.launchCameraAsync !== 'function' ||
        typeof ImagePicker.launchImageLibraryAsync !== 'function'
      ) {
        setErrorMessage(IMAGE_MODULE_BUILD_REQUIRED);
        return;
      }

      if (source === 'camera') {
        const permission =
          await ImagePicker.requestCameraPermissionsAsync();

        if (!permission.granted) {
          Alert.alert(
            'Brak dostępu do aparatu',
            'Zezwól aplikacji na użycie aparatu, aby zrobić zdjęcie.',
          );
          return;
        }
      }

      const result =
        source === 'camera'
          ? await ImagePicker.launchCameraAsync({
              mediaTypes: ['images'],
              quality: 1,
            })
          : await ImagePicker.launchImageLibraryAsync({
              mediaTypes: ['images'],
              allowsMultipleSelection: false,
              quality: 1,
            });

      if (!result.canceled) {
        await prepareImage(result.assets[0].uri);
      }
    } catch (error) {
      if (isMissingNativeModule(error)) {
        setErrorMessage(IMAGE_MODULE_BUILD_REQUIRED);
      } else {
        console.error('Nie udało się otworzyć źródła zdjęcia.', error);
        setErrorMessage('Nie udało się otworzyć zdjęcia. Spróbuj ponownie.');
      }
    }
  };

  const sendMessage = async () => {
    const text = draft.trim();

    if ((!text && !pendingImage) || busy) return;

    const messageContent =
      text ||
      'Proszę przeanalizuj to zdjęcie pod kątem problemu ze sprzątaniem.';
    const userMessage: ChatMessage = {
      id: createMessageId(),
      role: 'user',
      content: messageContent,
      ...(pendingImage ? { imageUri: pendingImage.uri } : {}),
    };
    const history = [...messages, userMessage]
      .slice(-10)
      .map(({ role, content }) => ({ role, content }));

    setMessages((current) => [...current, userMessage]);
    setIsSending(true);
    setErrorMessage(null);

    try {
      const reply = await askCleaningAssistant(
        history,
        pendingImage?.base64,
      );
      setMessages((current) => [
        ...current,
        { id: createMessageId(), role: 'assistant', content: reply },
      ]);
      setDraft('');
      setPendingImage(null);
    } catch (error) {
      console.error('Nie udało się uzyskać odpowiedzi asystenta.', error);
      setMessages((current) =>
        current.filter((message) => message.id !== userMessage.id),
      );
      setErrorMessage(
        'Nie udało się wysłać wiadomości. Sprawdź połączenie i spróbuj ponownie.',
      );
    } finally {
      setIsSending(false);
    }
  };

  return (
    <SafeAreaView style={styles.safeArea} edges={['bottom']}>
      <ScreenHeader
        title="Asystent sprzątania"
        subtitle="Porady tekstowe i analiza zdjęć"
        onBack={canGoBack ? goBack : () => resetTo({ name: 'home' })}
      />

      <View style={styles.privacyNotice}>
        <AppText style={styles.privacyText}>
          Wiadomości i wysłane zdjęcia są przekazywane do OpenAI. Historia
          rozmowy nie jest zapisywana w aplikacji.
        </AppText>
      </View>

      <KeyboardAvoidingView
        style={styles.conversation}
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      >
        <ScrollView
          ref={messageListRef}
          style={styles.messageList}
          contentContainerStyle={styles.messageContent}
          keyboardShouldPersistTaps="handled"
          onContentSizeChange={() =>
            messageListRef.current?.scrollToEnd({ animated: true })
          }
        >
          {messages.map((message) => {
            const isUser = message.role === 'user';

            return (
              <View
                key={message.id}
                style={[
                  styles.messageRow,
                  isUser && styles.userMessageRow,
                ]}
              >
                {!isUser && (
                  <View style={styles.avatar}>
                    <Sparkles size={15} color={COLORS.green} />
                  </View>
                )}
                <View
                  style={[
                    styles.messageBubble,
                    isUser ? styles.userBubble : styles.assistantBubble,
                  ]}
                >
                  {message.imageUri ? (
                    <Image
                      source={{ uri: message.imageUri }}
                      style={styles.messageImage}
                      resizeMode="cover"
                      accessibilityLabel="Zdjęcie dołączone do wiadomości"
                    />
                  ) : null}
                  <AppText
                    style={[
                      styles.messageText,
                      isUser && styles.userMessageText,
                    ]}
                  >
                    {message.content}
                  </AppText>
                </View>
              </View>
            );
          })}
          {isSending ? (
            <View style={styles.loadingRow}>
              <ActivityIndicator size="small" color={COLORS.green} />
              <AppText style={styles.loadingText}>Przygotowuję odpowiedź…</AppText>
            </View>
          ) : null}
        </ScrollView>

        <View style={styles.composer}>
          {errorMessage ? (
            <AppText style={styles.errorText} accessibilityRole="alert">
              {errorMessage}
            </AppText>
          ) : null}

          {pendingImage ? (
            <View style={styles.imagePreview}>
              <Image
                source={{ uri: pendingImage.uri }}
                style={styles.previewImage}
                accessibilityLabel="Wybrane zdjęcie"
              />
              <Pressable
                onPress={() => setPendingImage(null)}
                accessibilityRole="button"
                accessibilityLabel="Usuń wybrane zdjęcie"
                style={styles.removeImageButton}
              >
                <X size={16} color={COLORS.white} />
              </Pressable>
            </View>
          ) : null}

          {isPreparingImage ? (
            <View style={styles.preparingRow}>
              <ActivityIndicator size="small" color={COLORS.green} />
              <AppText style={styles.loadingText}>
                Przygotowuję zdjęcie…
              </AppText>
            </View>
          ) : null}

          <View style={styles.inputRow}>
            <Pressable
              onPress={() => chooseImage('library')}
              disabled={busy}
              accessibilityRole="button"
              accessibilityLabel="Wybierz zdjęcie z galerii"
              style={({ pressed }) => [
                styles.attachButton,
                pressed && styles.pressed,
                busy && styles.disabled,
              ]}
            >
              <ImagePlus size={20} color={COLORS.green} />
            </Pressable>
            <Pressable
              onPress={() => chooseImage('camera')}
              disabled={busy}
              accessibilityRole="button"
              accessibilityLabel="Zrób zdjęcie aparatem"
              style={({ pressed }) => [
                styles.attachButton,
                pressed && styles.pressed,
                busy && styles.disabled,
              ]}
            >
              <Camera size={20} color={COLORS.green} />
            </Pressable>

            <TextInput
              value={draft}
              onChangeText={setDraft}
              editable={!busy}
              maxLength={2000}
              multiline
              placeholder="Opisz, z czym potrzebujesz pomocy…"
              placeholderTextColor={COLORS.muted}
              accessibilityLabel="Wiadomość do asystenta"
              style={styles.textInput}
              onFocus={() =>
                messageListRef.current?.scrollToEnd({ animated: true })
              }
            />

            <Pressable
              onPress={sendMessage}
              disabled={busy || (!draft.trim() && !pendingImage)}
              accessibilityRole="button"
              accessibilityLabel="Wyślij wiadomość"
              style={({ pressed }) => [
                styles.sendButton,
                pressed && styles.pressed,
                (busy || (!draft.trim() && !pendingImage)) &&
                  styles.disabledSendButton,
              ]}
            >
              {isSending ? (
                <ActivityIndicator size="small" color={COLORS.white} />
              ) : (
                <Send size={18} color={COLORS.white} />
              )}
            </Pressable>
          </View>
        </View>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safeArea: {
    flex: 1,
    backgroundColor: COLORS.background,
  },
  privacyNotice: {
    marginHorizontal: 20,
    marginBottom: 8,
    borderRadius: 12,
    backgroundColor: COLORS.lightGreen,
    paddingHorizontal: 12,
    paddingVertical: 9,
  },
  privacyText: {
    color: COLORS.dark,
    fontSize: 11,
    lineHeight: 16,
    fontFamily: fontFamilies.regular,
  },
  conversation: {
    flex: 1,
  },
  messageList: {
    flex: 1,
  },
  messageContent: {
    paddingHorizontal: 16,
    paddingTop: 8,
    paddingBottom: 18,
    gap: 12,
  },
  messageRow: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    gap: 8,
  },
  userMessageRow: {
    justifyContent: 'flex-end',
  },
  avatar: {
    width: 28,
    height: 28,
    borderRadius: 14,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: COLORS.lightGreen,
  },
  messageBubble: {
    maxWidth: '86%',
    borderRadius: 18,
    paddingHorizontal: 14,
    paddingVertical: 11,
  },
  assistantBubble: {
    borderBottomLeftRadius: 5,
    backgroundColor: COLORS.white,
  },
  userBubble: {
    borderBottomRightRadius: 5,
    backgroundColor: COLORS.green,
  },
  messageText: {
    color: COLORS.dark,
    fontSize: 14,
    lineHeight: 21,
    fontFamily: fontFamilies.regular,
  },
  userMessageText: {
    color: COLORS.white,
  },
  messageImage: {
    width: 220,
    height: 150,
    marginBottom: 8,
    borderRadius: 12,
    backgroundColor: COLORS.border,
  },
  loadingRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 9,
    paddingLeft: 36,
    paddingVertical: 5,
  },
  loadingText: {
    color: COLORS.muted,
    fontSize: 12,
    fontFamily: fontFamilies.regular,
  },
  composer: {
    borderTopWidth: 1,
    borderTopColor: COLORS.border,
    backgroundColor: COLORS.white,
    paddingHorizontal: 12,
    paddingTop: 10,
    paddingBottom: 8,
  },
  errorText: {
    marginHorizontal: 6,
    marginBottom: 8,
    color: COLORS.error,
    fontSize: 12,
    lineHeight: 17,
    fontFamily: fontFamilies.medium,
  },
  imagePreview: {
    alignSelf: 'flex-start',
    marginHorizontal: 5,
    marginBottom: 8,
  },
  previewImage: {
    width: 66,
    height: 66,
    borderRadius: 12,
    backgroundColor: COLORS.border,
  },
  removeImageButton: {
    position: 'absolute',
    top: -6,
    right: -6,
    width: 24,
    height: 24,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: COLORS.dark,
  },
  preparingRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 6,
    paddingBottom: 8,
  },
  inputRow: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    gap: 5,
  },
  attachButton: {
    width: 38,
    height: 42,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 19,
  },
  textInput: {
    flex: 1,
    minHeight: 42,
    maxHeight: 110,
    borderRadius: 18,
    backgroundColor: '#f6f4ef',
    paddingHorizontal: 13,
    paddingTop: 11,
    paddingBottom: 9,
    color: COLORS.dark,
    fontSize: 14,
    lineHeight: 20,
    fontFamily: fontFamilies.regular,
  },
  sendButton: {
    width: 42,
    height: 42,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 21,
    backgroundColor: COLORS.green,
  },
  disabledSendButton: {
    opacity: 0.45,
  },
  disabled: {
    opacity: 0.45,
  },
  pressed: {
    opacity: 0.72,
  },
});
