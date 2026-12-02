export type AccountDeletionLifecycleStatus = 'pending' | 'completed';

export interface AccountDeletionLifecycleOperation {
  userId: string;
  operationId: string;
  secret: string;
}

export interface AccountDeletionLifecycleDependencies {
  checkStatus(
    operation: AccountDeletionLifecycleOperation,
  ): Promise<AccountDeletionLifecycleStatus>;
  signOutLocally(): Promise<void>;
  clearRecoveryHint(userId: string): Promise<void>;
  clearOperation(userId: string): Promise<void>;
}

export interface AccountDeletionRecoveryDependencies {
  loadOperation(
    userId: string,
  ): Promise<AccountDeletionLifecycleOperation | null>;
  finalize(
    operation: AccountDeletionLifecycleOperation,
  ): Promise<AccountDeletionLifecycleStatus>;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function isResponseLike(value: unknown): value is Response {
  return (
    isRecord(value) &&
    typeof value.status === 'number' &&
    typeof value.clone === 'function'
  );
}

export async function describeAccountDeletionError(
  error: unknown,
): Promise<string> {
  const context = isRecord(error) ? error.context : null;
  if (!isResponseLike(context)) {
    return 'Nie udało się połączyć z usługą sprawdzania statusu. Operacja została zachowana; ponów sprawdzenie.';
  }

  let code: string | null = null;
  try {
    const body: unknown = await context.clone().json();
    if (
      isRecord(body) &&
      typeof body.code === 'string' &&
      /^[A-Z0-9_]{1,64}$/.test(body.code)
    ) {
      code = body.code;
    }
  } catch {
    // Keep the HTTP status when the server response is not JSON.
  }

  if (code === 'OPERATION_NOT_AVAILABLE') {
    return 'Serwer nie udostępnił zapisanej operacji (HTTP 404, OPERATION_NOT_AVAILABLE). Nie można potwierdzić jej wyniku; operacja została zachowana.';
  }

  if (code === 'STATUS_LOOKUP_FAILED') {
    return 'Serwer nie mógł sprawdzić statusu (HTTP 503, STATUS_LOOKUP_FAILED). Operacja została zachowana; ponów sprawdzenie.';
  }

  const responseCode = code ? `, ${code}` : '';
  return `Serwer zwrócił błąd podczas sprawdzania statusu (HTTP ${context.status}${responseCode}). Operacja została zachowana; ponów sprawdzenie.`;
}

export async function recoverAccountDeletionAfterRestart(
  userId: string,
  dependencies: AccountDeletionRecoveryDependencies,
): Promise<AccountDeletionLifecycleStatus | null> {
  const operation = await dependencies.loadOperation(userId);
  if (!operation) return null;
  if (operation.userId !== userId) {
    throw new Error('The saved deletion operation belongs to another user.');
  }

  return dependencies.finalize(operation);
}

export async function finalizeAccountDeletionIfCompleted(
  operation: AccountDeletionLifecycleOperation,
  dependencies: AccountDeletionLifecycleDependencies,
): Promise<AccountDeletionLifecycleStatus> {
  const status = await dependencies.checkStatus(operation);
  if (status !== 'completed') return status;

  await dependencies.signOutLocally();
  await dependencies.clearRecoveryHint(operation.userId);
  await dependencies.clearOperation(operation.userId);

  return 'completed';
}
