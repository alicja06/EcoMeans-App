import { Platform } from 'react-native';
import { supabase } from '@/lib/supabase';

const operationStorageKey = 'account-deletion-operation';

async function getSecureStore() {
  if (Platform.OS === 'web') return null;
  return import('expo-secure-store');
}

export type AccountDeletionStatus = 'pending' | 'completed' | 'unknown';

export interface AccountDeletionOperation {
  operationId: string;
  secret: string;
}

function isOperation(value: unknown): value is AccountDeletionOperation {
  if (typeof value !== 'object' || value === null) return false;

  const operation = value as Record<string, unknown>;
  return (
    typeof operation.operationId === 'string' &&
    /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(
      operation.operationId,
    ) &&
    typeof operation.secret === 'string' &&
    /^[0-9a-f]{64}$/.test(operation.secret)
  );
}

export async function createAccountDeletionOperation(): Promise<AccountDeletionOperation> {
  const secureStore = await getSecureStore();
  if (!secureStore || !(await secureStore.isAvailableAsync())) {
    throw new Error('Secure storage is unavailable on this device.');
  }

  const Crypto = await import('expo-crypto');
  const bytes = await Crypto.getRandomBytesAsync(32);
  const secret = Array.from(bytes, (byte) =>
    byte.toString(16).padStart(2, '0'),
  ).join('');

  return {
    operationId: Crypto.randomUUID(),
    secret,
  };
}

export async function saveAccountDeletionOperation(
  operation: AccountDeletionOperation,
): Promise<void> {
  const secureStore = await getSecureStore();
  if (!secureStore || !(await secureStore.isAvailableAsync())) {
    throw new Error('Secure storage is unavailable on this device.');
  }

  await secureStore.setItemAsync(operationStorageKey, JSON.stringify(operation));
}

export async function loadAccountDeletionOperation(): Promise<AccountDeletionOperation | null> {
  const secureStore = await getSecureStore();
  if (!secureStore || !(await secureStore.isAvailableAsync())) return null;

  const storedOperation = await secureStore.getItemAsync(operationStorageKey);
  if (!storedOperation) return null;

  let parsed: unknown;
  try {
    parsed = JSON.parse(storedOperation);
  } catch {
    throw new Error('Stored account deletion data is invalid.');
  }

  if (!isOperation(parsed)) {
    throw new Error('Stored account deletion data is invalid.');
  }

  return parsed;
}

export async function clearAccountDeletionOperation(): Promise<void> {
  const secureStore = await getSecureStore();
  if (!secureStore || !(await secureStore.isAvailableAsync())) return;

  await secureStore.deleteItemAsync(operationStorageKey);
}

export async function requestAccountDeletion(
  operation: AccountDeletionOperation,
): Promise<AccountDeletionStatus> {
  const { data, error } = await supabase.functions.invoke<{
    status?: unknown;
  }>('delete-account', {
    body: {
      action: 'delete',
      operationId: operation.operationId,
      secret: operation.secret,
    },
  });

  if (error) throw error;
  return getStatus(data?.status);
}

export async function checkAccountDeletionStatus(
  operation: AccountDeletionOperation,
): Promise<AccountDeletionStatus> {
  const { data, error } = await supabase.functions.invoke<{
    status?: unknown;
  }>('delete-account', {
    body: {
      action: 'status',
      operationId: operation.operationId,
      secret: operation.secret,
    },
  });

  if (error) throw error;
  return getStatus(data?.status);
}

function getStatus(value: unknown): AccountDeletionStatus {
  if (value === 'pending' || value === 'completed') return value;
  return 'unknown';
}
