import { createClient } from 'npm:@supabase/supabase-js@2';

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers':
    'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      ...corsHeaders,
      'Content-Type': 'application/json',
    },
  });
}

function getDefaultKey(name: string) {
  const rawValue = Deno.env.get(name);

  if (!rawValue) {
    throw new Error(`Missing Edge Function environment variable: ${name}`);
  }

  let keys: unknown;

  try {
    keys = JSON.parse(rawValue);
  } catch {
    throw new Error(`Invalid Edge Function key map: ${name}`);
  }

  if (
    typeof keys !== 'object' ||
    keys === null ||
    !('default' in keys) ||
    typeof keys.default !== 'string'
  ) {
    throw new Error(`Default key is missing from Edge Function key map: ${name}`);
  }

  return keys.default;
}

type OperationStatus = 'pending' | 'completed' | 'unknown';

const operationIdPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const operationSecretPattern = /^[0-9a-f]{64}$/;

function isOperationStatus(value: unknown): value is OperationStatus {
  return value === 'pending' || value === 'completed' || value === 'unknown';
}

function deletionStatusResponse(status: OperationStatus) {
  return jsonResponse(
    {
      status,
      deleted: status === 'completed',
      retryable: status !== 'completed',
    },
    200,
  );
}

Deno.serve(async (request) => {
  if (request.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders });
  }

  if (request.method !== 'POST') {
    return jsonResponse({ error: 'Method not allowed.' }, 405);
  }

  try {
    let payload: unknown;

    try {
      payload = await request.json();
    } catch {
      return jsonResponse({ error: 'Invalid request body.' }, 400);
    }

    if (typeof payload !== 'object' || payload === null) {
      return jsonResponse({ error: 'Invalid request body.' }, 400);
    }

    const body = payload as {
      action?: unknown;
      operationId?: unknown;
      secret?: unknown;
    };

    if (
      (body.action !== 'delete' && body.action !== 'status') ||
      typeof body.operationId !== 'string' ||
      !operationIdPattern.test(body.operationId) ||
      typeof body.secret !== 'string' ||
      !operationSecretPattern.test(body.secret)
    ) {
      return jsonResponse({ error: 'Invalid operation request.' }, 400);
    }

    const supabaseUrl = Deno.env.get('SUPABASE_URL');

    if (!supabaseUrl) {
      throw new Error('Missing Edge Function environment variable: SUPABASE_URL');
    }

    const secretKey = getDefaultKey('SUPABASE_SECRET_KEYS');
    const adminClient = createClient(supabaseUrl, secretKey, {
      auth: { autoRefreshToken: false, persistSession: false },
    });

    if (body.action === 'status') {
      const { data: status, error: statusError } = await adminClient.rpc(
        'get_account_deletion_status',
        {
          p_operation_id: body.operationId,
          p_secret: body.secret,
        },
      );

      if (statusError || !isOperationStatus(status)) {
        return deletionStatusResponse('unknown');
      }

      return deletionStatusResponse(status);
    }

    const authorization = request.headers.get('Authorization');

    if (!authorization) {
      return jsonResponse({ error: 'Authentication required.' }, 401);
    }

    const publishableKey = getDefaultKey('SUPABASE_PUBLISHABLE_KEYS');
    const userClient = createClient(supabaseUrl, publishableKey, {
      auth: { autoRefreshToken: false, persistSession: false },
      global: { headers: { Authorization: authorization } },
    });

    const {
      data: { user },
      error: userError,
    } = await userClient.auth.getUser();

    if (userError || !user) {
      return jsonResponse({ error: 'A valid session is required.' }, 401);
    }

    const { data: preparedStatus, error: prepareError } = await adminClient.rpc(
      'prepare_account_deletion',
      {
        p_user_id: user.id,
        p_operation_id: body.operationId,
        p_secret: body.secret,
      },
    );

    if (prepareError) {
      console.error('Could not prepare account deletion operation.');
      const { data: status, error: statusError } = await adminClient.rpc(
        'get_account_deletion_status',
        {
          p_operation_id: body.operationId,
          p_secret: body.secret,
        },
      );

      if (!statusError && isOperationStatus(status)) {
        return deletionStatusResponse(status);
      }

      return deletionStatusResponse('unknown');
    }

    if (preparedStatus === 'completed') {
      return deletionStatusResponse('completed');
    }

    if (preparedStatus !== 'pending') {
      return deletionStatusResponse('unknown');
    }

    const { error: deleteError } =
      await adminClient.auth.admin.deleteUser(user.id, false);

    if (deleteError) {
      console.error('Auth user deletion failed.');
      const { data: status, error: statusError } = await adminClient.rpc(
        'get_account_deletion_status',
        {
          p_operation_id: body.operationId,
          p_secret: body.secret,
        },
      );

      if (!statusError && isOperationStatus(status)) {
        return deletionStatusResponse(status);
      }

      return deletionStatusResponse('unknown');
    }

    return deletionStatusResponse('completed');
  } catch {
    console.error('Account deletion request failed.');
    return jsonResponse({ error: 'Account deletion failed.' }, 500);
  }
});
