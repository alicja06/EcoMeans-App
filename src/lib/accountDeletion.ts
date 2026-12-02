import { Platform } from 'react-native';
import { supabase } from '@/lib/supabase';

const operationStorageKeyPrefix = 'account-deletion-operation-';
const legacyOperationStorageKey = 'account-deletion-operation';
const recoveryHintStorageKey = 'account-deletion-recovery-hint';
const uuidPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export type AccountDeletionStatus = 'pending' | 'completed';

export interface AccountDeletionOperation {
  userId: string;
  operationId: string;
  secret: string;
}

export interface AccountDeletionRecoveryHint {
  userId: string;
  email: string | null;
}

async function getSecureStore() {
  if (Platform.OS === 'web') {
    throw new Error('Secure storage is unavailable on this platform.');
  }

  const secureStore = await import('expo-secure-store');
  if (!(await secureStore.isAvailableAsync())) {
    throw new Error('Secure storage is unavailable on this device.');
  }

  return secureStore;
}

function operationStorageKey(userId: string) {
  return `${operationStorageKeyPrefix}${userId}`;
}

function isOperation(
  value: unknown,
  userId: string,
): value is AccountDeletionOperation {
  if (typeof value !== 'object' || value === null) return false;

  const operation = value as Record<string, unknown>;
  return (
    operation.userId === userId &&
    typeof operation.operationId === 'string' &&
    uuidPattern.test(operation.operationId) &&
    typeof operation.secret === 'string' &&
    /^[0-9a-f]{64}$/.test(operation.secret)
  );
}

function isLegacyOperation(
  value: unknown,
): value is { userId?: string; operationId: string; secret: string } {
  if (typeof value !== 'object' || value === null) return false;

  const operation = value as Record<string, unknown>;
  return (
    (operation.userId === undefined ||
      (typeof operation.userId === 'string' &&
        uuidPattern.test(operation.userId))) &&
    typeof operation.operationId === 'string' &&
    uuidPattern.test(operation.operationId) &&
    typeof operation.secret === 'string' &&
    /^[0-9a-f]{64}$/.test(operation.secret)
  );
}

function isOperationUnavailableError(error: unknown) {
  if (
    typeof error !== 'object' ||
    error === null ||
    !('context' in error) ||
    typeof error.context !== 'object' ||
    error.context === null ||
    !('status' in error.context)
  ) {
    return false;
  }

  return error.context.status === 404;
}

function isRecoveryHint(value: unknown): value is AccountDeletionRecoveryHint {
  if (typeof value !== 'object' || value === null) return false;

  const hint = value as Record<string, unknown>;
  return (
    typeof hint.userId === 'string' &&
    uuidPattern.test(hint.userId) &&
    (typeof hint.email === 'string' || hint.email === null)
  );
}

function isRecoveryHints(value: unknown): value is AccountDeletionRecoveryHint[] {
  return Array.isArray(value) && value.every(isRecoveryHint);
}

function getStatus(value: unknown): AccountDeletionStatus {
  if (value === 'pending' || value === 'completed') return value;
  throw new Error('The server returned an invalid account deletion status.');
}

async function invokeDeletionFunction(
  body: Record<string, string>,
): Promise<AccountDeletionStatus> {
  const { data, error } = await supabase.functions.invoke<{
    status?: unknown;
  }>('delete-account', { body });

  if (error) throw error;
  return getStatus(data?.status);
}

export async function createAccountDeletionOperation(
  userId: string,
): Promise<AccountDeletionOperation> {
  if (!uuidPattern.test(userId)) {
    throw new Error('A valid user is required to start account deletion.');
  }

  await getSecureStore();
  const Crypto = await import('expo-crypto');
  const bytes = await Crypto.getRandomBytesAsync(32);
  const secret = Array.from(bytes, (byte) =>
    byte.toString(16).padStart(2, '0'),
  ).join('');

  return {
    userId,
    operationId: Crypto.randomUUID(),
    secret,
  };
}

export async function saveAccountDeletionOperation(
  userId: string,
  operation: AccountDeletionOperation,
): Promise<void> {
  if (!isOperation(operation, userId)) {
    throw new Error('Account deletion data does not belong to this user.');
  }

  const secureStore = await getSecureStore();
  await secureStore.setItemAsync(
    operationStorageKey(userId),
    JSON.stringify(operation),
  );
}

export async function loadAccountDeletionOperation(
  userId: string,
): Promise<AccountDeletionOperation | null> {
  if (!uuidPattern.test(userId)) {
    throw new Error('A valid user is required to restore account deletion.');
  }

  const secureStore = await getSecureStore();
  const storedOperation = await secureStore.getItemAsync(
    operationStorageKey(userId),
  );
  if (storedOperation) {
    let parsed: unknown;
    try {
      parsed = JSON.parse(storedOperation);
    } catch {
      throw new Error('Stored account deletion data is invalid.');
    }

    if (!isOperation(parsed, userId)) {
      throw new Error('Stored account deletion data is invalid.');
    }

    return parsed;
  }

  const legacyOperation = await secureStore.getItemAsync(
    legacyOperationStorageKey,
  );
  if (!legacyOperation) return null;

  let parsed: unknown;
  try {
    parsed = JSON.parse(legacyOperation);
  } catch {
    throw new Error('Stored account deletion data is invalid.');
  }

  if (!isLegacyOperation(parsed) || (parsed.userId && parsed.userId !== userId)) {
    return null;
  }

  const recoveredOperation: AccountDeletionOperation = {
    userId,
    operationId: parsed.operationId,
    secret: parsed.secret,
  };

  try {
    await checkAccountDeletionStatus(recoveredOperation);
  } catch (error) {
    if (isOperationUnavailableError(error)) return null;
    throw new Error('The saved account deletion operation could not be verified.');
  }

  await secureStore.setItemAsync(
    operationStorageKey(userId),
    JSON.stringify(recoveredOperation),
  );
  await secureStore.deleteItemAsync(legacyOperationStorageKey);
  return recoveredOperation;
}

export async function clearAccountDeletionOperation(
  userId: string,
): Promise<void> {
  const secureStore = await getSecureStore();
  await secureStore.deleteItemAsync(operationStorageKey(userId));
}

export async function saveAccountDeletionRecoveryHint(
  userId: string,
  email: string | null,
): Promise<void> {
  if (!uuidPattern.test(userId)) {
    throw new Error('A valid user is required to save account recovery data.');
  }

  const secureStore = await getSecureStore();
  const normalizedEmail = email?.trim().toLowerCase() || null;
  const existingHints = await loadAccountDeletionRecoveryHints();
  const recoveryHints = existingHints.filter((hint) => hint.userId !== userId);
  recoveryHints.push({ userId, email: normalizedEmail });
  await secureStore.setItemAsync(
    recoveryHintStorageKey,
    JSON.stringify(recoveryHints),
  );
}

export async function loadAccountDeletionRecoveryHints(): Promise<AccountDeletionRecoveryHint[]> {
  const secureStore = await getSecureStore();
  const storedHint = await secureStore.getItemAsync(recoveryHintStorageKey);
  if (!storedHint) return [];

  let parsed: unknown;
  try {
    parsed = JSON.parse(storedHint);
  } catch {
    throw new Error('Stored account recovery data is invalid.');
  }

  if (!isRecoveryHints(parsed)) {
    throw new Error('Stored account recovery data is invalid.');
  }

  return parsed;
}

export async function clearAccountDeletionRecoveryHint(
  userId: string,
): Promise<void> {
  const secureStore = await getSecureStore();
  const storedHint = await secureStore.getItemAsync(recoveryHintStorageKey);
  if (!storedHint) return;

  let parsed: unknown;
  try {
    parsed = JSON.parse(storedHint);
  } catch {
    throw new Error('Stored account recovery data is invalid.');
  }

  if (!isRecoveryHints(parsed)) {
    throw new Error('Stored account recovery data is invalid.');
  }

  const remainingHints = parsed.filter((hint) => hint.userId !== userId);
  if (remainingHints.length === 0) {
    await secureStore.deleteItemAsync(recoveryHintStorageKey);
  } else {
    await secureStore.setItemAsync(
      recoveryHintStorageKey,
      JSON.stringify(remainingHints),
    );
  }
}

export async function requestAccountDeletion(
  operation: AccountDeletionOperation,
): Promise<AccountDeletionStatus> {
  const {
    data: { user },
    error,
  } = await supabase.auth.getUser();

  if (error) throw error;
  if (!user || user.id !== operation.userId) {
    throw new Error('Sign in with the account being deleted to continue.');
  }

  return invokeDeletionFunction({
    action: 'delete',
    userId: operation.userId,
    operationId: operation.operationId,
    secret: operation.secret,
  });
}

export async function checkAccountDeletionStatus(
  operation: AccountDeletionOperation,
): Promise<AccountDeletionStatus> {
  const {
    data: { session },
    error,
  } = await supabase.auth.getSession();

  if (error) throw error;
  if (session?.user.id && session.user.id !== operation.userId) {
    throw new Error('This deletion operation belongs to another account.');
  }

  return invokeDeletionFunction({
    action: 'status',
    userId: operation.userId,
    operationId: operation.operationId,
    secret: operation.secret,
  });
}
