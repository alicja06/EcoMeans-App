
import 'react-native-url-polyfill/auto';

import AsyncStorage from '@react-native-async-storage/async-storage';
import { createClient } from '@supabase/supabase-js';

const serverStorage = {
  getItem: async (_key: string) => null,
  setItem: async (_key: string, _value: string) => undefined,
  removeItem: async (_key: string) => undefined,
};

const authStorage =
  typeof window === 'undefined' ? serverStorage : AsyncStorage;

const supabaseUrl = process.env.EXPO_PUBLIC_SUPABASE_URL;
const supabaseAnonKey = process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY;

if (!supabaseUrl || !supabaseAnonKey) {
  throw new Error(
    'Brakuje konfiguracji Supabase. Sprawdź plik .env.local w projekcie EcoMeansMobile.',
  );
}

export const supabase = createClient(supabaseUrl, supabaseAnonKey, {
  auth: {
    storage: authStorage,
    autoRefreshToken: true,
    persistSession: true,
    detectSessionInUrl: false,
    flowType: 'pkce',
    experimental: {
      appendPkceFlowIdToRedirects: true,
    },
  },
});

const pendingCodeExchanges = new Map<
  string,
  ReturnType<typeof supabase.auth.exchangeCodeForSession>
>();

export function exchangeCodeForSessionOnce(code: string, flowId?: string) {
  const pendingExchange = pendingCodeExchanges.get(code);
  if (pendingExchange) return pendingExchange;

  const exchange = flowId
    ? supabase.auth.exchangeCodeForSession(code, { flowId })
    : supabase.auth.exchangeCodeForSession(code);

  pendingCodeExchanges.set(code, exchange);

  const clearPendingExchange = () => {
    if (pendingCodeExchanges.get(code) === exchange) {
      pendingCodeExchanges.delete(code);
    }
  };

  void exchange.then(clearPendingExchange, clearPendingExchange);

  return exchange;
}
