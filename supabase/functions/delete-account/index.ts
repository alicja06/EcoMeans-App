import { createClient } from 'npm:@supabase/supabase-js@2';
import {
  handleDeleteAccountRequest,
  type DeletionDependencies,
} from './handler.ts';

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

async function createDependencies(): Promise<DeletionDependencies> {
  const supabaseUrl = Deno.env.get('SUPABASE_URL');
  if (!supabaseUrl) {
    throw new Error('Missing Edge Function environment variable: SUPABASE_URL');
  }

  const secretKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');

if (!secretKey) {
  throw new Error('SUPABASE_SERVICE_ROLE_KEY is not configured');
}
  const adminClient = createClient(supabaseUrl, secretKey, {
    auth: { autoRefreshToken: false, persistSession: false },
  });

  return {
    async authenticate(authorization) {
      const publishableKey = getDefaultKey('SUPABASE_PUBLISHABLE_KEYS');
      const userClient = createClient(supabaseUrl, publishableKey, {
        auth: { autoRefreshToken: false, persistSession: false },
        global: { headers: { Authorization: authorization } },
      });
      const {
        data: { user },
        error,
      } = await userClient.auth.getUser();

      if (error) {
        if (error.status === 401) return null;
        throw error;
      }

      return user ? { id: user.id } : null;
    },
    async prepare(userId, operationId, secret) {
      const { data, error } = await adminClient.rpc(
        'prepare_account_deletion',
        {
          p_user_id: userId,
          p_operation_id: operationId,
          p_secret: secret,
        },
      );
      if (error) throw error;
      return data;
    },
    async getStatus(userId, operationId, secret) {
      const { data, error } = await adminClient.rpc(
        'get_account_deletion_status',
        {
          p_user_id: userId,
          p_operation_id: operationId,
          p_secret: secret,
        },
      );
      if (error) throw error;
      return data;
    },
    async accountExists(userId) {
      const { data, error } =
        await adminClient.auth.admin.getUserById(userId);
      if (error) {
        if (error.status === 404 || error.code === 'user_not_found') {
          return false;
        }
        throw error;
      }

      return Boolean(data.user);
    },
    async deleteUser(userId) {
      const { error } = await adminClient.auth.admin.deleteUser(userId, false);
      if (error) throw error;
    },
  };
}

Deno.serve((request) =>
  handleDeleteAccountRequest(request, createDependencies),
);
