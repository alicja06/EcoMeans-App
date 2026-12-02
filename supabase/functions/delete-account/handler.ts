export type AccountDeletionStatus = 'pending' | 'completed';

export interface DeletionDependencies {
  authenticate(authorization: string): Promise<{ id: string } | null>;
  prepare(
    userId: string,
    operationId: string,
    secret: string,
  ): Promise<unknown>;
  getStatus(
    userId: string,
    operationId: string,
    secret: string,
  ): Promise<unknown>;
  accountExists(userId: string): Promise<boolean>;
  deleteUser(userId: string): Promise<void>;
}

type RequestBody = {
  action?: unknown;
  userId?: unknown;
  operationId?: unknown;
  secret?: unknown;
};

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers':
    'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

const operationIdPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const operationSecretPattern = /^[0-9a-f]{64}$/;

function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      ...corsHeaders,
      'Content-Type': 'application/json',
    },
  });
}

function errorCode(error: unknown) {
  if (
    typeof error === 'object' &&
    error !== null &&
    'code' in error &&
    typeof error.code === 'string' &&
    /^[a-zA-Z0-9_-]{1,64}$/.test(error.code)
  ) {
    return error.code;
  }

  return 'UNCLASSIFIED';
}

function logFailure(message: string, error: unknown) {
  console.error(message, { code: errorCode(error) });
}

function isStatus(value: unknown): value is AccountDeletionStatus {
  return value === 'pending' || value === 'completed';
}

function statusResponse(status: AccountDeletionStatus) {
  return jsonResponse({
    status,
    deleted: status === 'completed',
    retryable: status === 'pending',
  });
}

function failureResponse(
  status: number,
  code: string,
  message: string,
  retryable = false,
) {
  return jsonResponse(
    { error: message, code, retryable },
    status,
  );
}

function invalidCredentials(error: unknown) {
  return errorCode(error) === '42501';
}

async function getConfirmedStatus(
  dependencies: DeletionDependencies,
  userId: string,
  operationId: string,
  secret: string,
): Promise<AccountDeletionStatus> {
  const status = await dependencies.getStatus(userId, operationId, secret);
  if (!isStatus(status)) {
    throw Object.assign(new Error(), { code: 'INVALID_OPERATION_STATUS' });
  }

  if (status === 'completed' && (await dependencies.accountExists(userId))) {
    throw Object.assign(new Error(), { code: 'DELETION_NOT_CONFIRMED' });
  }

  return status;
}

export async function handleDeleteAccountRequest(
  request: Request,
  createDependencies: () => Promise<DeletionDependencies>,
): Promise<Response> {
  if (request.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders });
  }

  if (request.method !== 'POST') {
    return jsonResponse({ error: 'Method not allowed.' }, 405);
  }

  let payload: unknown;
  try {
    payload = await request.json();
  } catch {
    return jsonResponse({ error: 'Invalid request body.' }, 400);
  }

  if (typeof payload !== 'object' || payload === null) {
    return jsonResponse({ error: 'Invalid request body.' }, 400);
  }

  const body = payload as RequestBody;
  if (
    (body.action !== 'delete' && body.action !== 'status') ||
    typeof body.userId !== 'string' ||
    !operationIdPattern.test(body.userId) ||
    typeof body.operationId !== 'string' ||
    !operationIdPattern.test(body.operationId) ||
    typeof body.secret !== 'string' ||
    !operationSecretPattern.test(body.secret)
  ) {
    return jsonResponse({ error: 'Invalid operation request.' }, 400);
  }

  const authorization = request.headers.get('Authorization');
  if (body.action === 'delete' && !authorization) {
    return jsonResponse({ error: 'Authentication required.' }, 401);
  }

  try {
    const dependencies = await createDependencies();

if (body.action === 'status') {
  try {
    return statusResponse(
      await getConfirmedStatus(
        dependencies,
        body.userId,
        body.operationId,
        body.secret,
      ),
    );
  } catch (error) {
    if (invalidCredentials(error)) {
      return failureResponse(
        404,
        'OPERATION_NOT_AVAILABLE',
        'Operation not found or unavailable.',
      );
    }

    logFailure('Could not verify account deletion status.', error);
    return failureResponse(
      503,
      'STATUS_LOOKUP_FAILED',
      'Unable to verify account deletion status.',
      true,
    );
  }
}

    const authenticatedUser = await dependencies.authenticate(
      authorization as string,
    );
    if (!authenticatedUser) {
      return jsonResponse({ error: 'A valid session is required.' }, 401);
    }

    if (authenticatedUser.id !== body.userId) {
      return failureResponse(
        403,
        'ACCOUNT_MISMATCH',
        'The operation does not belong to the authenticated account.',
      );
    }

    let preparedStatus: unknown;
    try {
      preparedStatus = await dependencies.prepare(
        authenticatedUser.id,
        body.operationId,
        body.secret,
      );
    } catch (prepareError) {
      logFailure('Could not prepare account deletion operation.', prepareError);

      try {
        const currentStatus = await getConfirmedStatus(
          dependencies,
          authenticatedUser.id,
          body.operationId,
          body.secret,
        );
        if (currentStatus === 'completed') {
          return statusResponse(currentStatus);
        }
        preparedStatus = currentStatus;
      } catch (statusError) {
        if (invalidCredentials(statusError)) {
          return failureResponse(
            409,
            'OPERATION_NOT_AVAILABLE',
            'Unable to resume this account deletion operation.',
          );
        }

        logFailure(
          'Could not verify account deletion after preparation failed.',
          statusError,
        );
        return failureResponse(
          503,
          'PREPARATION_UNCONFIRMED',
          'Unable to verify the account deletion operation.',
          true,
        );
      }
    }

    if (preparedStatus === 'completed') {
      try {
        const currentStatus = await getConfirmedStatus(
          dependencies,
          authenticatedUser.id,
          body.operationId,
          body.secret,
        );
        return currentStatus === 'completed'
          ? statusResponse(currentStatus)
          : failureResponse(
              503,
              'DELETION_NOT_CONFIRMED',
              'Account deletion has not been confirmed.',
              true,
            );
      } catch (error) {
        logFailure('Could not confirm completed account deletion.', error);
        return failureResponse(
          503,
          'DELETION_NOT_CONFIRMED',
          'Account deletion has not been confirmed.',
          true,
        );
      }
    }

    if (preparedStatus !== 'pending') {
      return failureResponse(
        503,
        'INVALID_OPERATION_STATUS',
        'Unable to verify the account deletion operation.',
        true,
      );
    }

    try {
      await dependencies.deleteUser(authenticatedUser.id);
    } catch (deleteError) {
      logFailure('Auth user deletion failed.', deleteError);

      try {
        const currentStatus = await getConfirmedStatus(
          dependencies,
          authenticatedUser.id,
          body.operationId,
          body.secret,
        );
        if (currentStatus === 'completed') return statusResponse(currentStatus);
      } catch (statusError) {
        logFailure(
          'Could not verify account deletion after Auth deletion failed.',
          statusError,
        );
      }

      return failureResponse(
        503,
        'AUTH_DELETE_FAILED',
        'Account deletion could not be confirmed. Check the operation status before retrying.',
        true,
      );
    }

    try {
      const currentStatus = await getConfirmedStatus(
        dependencies,
        authenticatedUser.id,
        body.operationId,
        body.secret,
      );
      if (currentStatus === 'completed') return statusResponse(currentStatus);
    } catch (error) {
      logFailure('Could not confirm account deletion after Auth response.', error);
    }

    return failureResponse(
      503,
      'DELETION_NOT_CONFIRMED',
      'Account deletion has not been confirmed. Check the operation status before retrying.',
      true,
    );
  } catch (error) {
    logFailure('Account deletion request failed.', error);
    return failureResponse(
      500,
      'REQUEST_FAILED',
      'Account deletion request failed.',
      true,
    );
  }
}
