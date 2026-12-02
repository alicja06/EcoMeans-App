import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { supabase } from '@/lib/supabase';
import { useAuth } from '@/auth/AuthContext';
import {
  resolveHouseholdForUser,
  type HouseholdResolution,
} from '@/lib/householdResolution';

export type HouseholdRefreshResult =
  | { status: 'ready'; householdId: string }
  | { status: 'none'; householdId: null }
  | { status: 'stale'; householdId: null }
  | { status: 'error'; householdId: null };

interface HouseholdContextType {
  householdId: string | null;
  householdName: string | null;
  onboardingComplete: boolean;
  loading: boolean;
  loadError: string | null;
  refreshHousehold: () => Promise<HouseholdRefreshResult>;
  setCurrentHousehold: (householdId: string) => void;
  clearHousehold: () => void;
}

const HouseholdContext = createContext<HouseholdContextType | undefined>(
  undefined,
);

interface HouseholdProviderProps {
  children: ReactNode;
}

interface ResolvedHouseholdState extends HouseholdResolution {
  userId: string | null;
  loadError: string | null;
}

function getErrorMessage(error: unknown): string {
  if (error instanceof Error) return error.message;

  if (
    typeof error === 'object' &&
    error !== null &&
    'message' in error &&
    typeof error.message === 'string'
  ) {
    return error.message;
  }

  return 'Nie udało się pobrać danych gospodarstwa.';
}

export function HouseholdProvider({ children }: HouseholdProviderProps) {
  const { user, loading: authLoading } = useAuth();
  const userId = user?.id ?? null;
  const currentUserIdRef = useRef(userId);
  useLayoutEffect(() => {
    currentUserIdRef.current = userId;
  }, [userId]);

  const [resolvedState, setResolvedState] =
    useState<ResolvedHouseholdState | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const requestIdRef = useRef(0);

  const refreshHousehold = useCallback(async (): Promise<HouseholdRefreshResult> => {
    const requestId = ++requestIdRef.current;
    const requestedUserId = userId;

    if (!requestedUserId) {
      setResolvedState({
        userId: null,
        householdId: null,
        householdName: null,
        onboardingComplete: false,
        loadError: null,
      });
      setRefreshing(false);
      return { status: 'none', householdId: null };
    }

    const isCurrent = () =>
      requestId === requestIdRef.current &&
      currentUserIdRef.current === requestedUserId;

    setRefreshing(true);

    try {
      const resolution = await resolveHouseholdForUser(requestedUserId, {
        findMembership: async (targetUserId) => {
          const { data, error } = await supabase
            .from('household_members')
            .select('household_id')
            .eq('user_id', targetUserId)
            .maybeSingle();

          if (error) throw error;
          return data ? { householdId: data.household_id } : null;
        },
        findHousehold: async (targetHouseholdId) => {
          const { data, error } = await supabase
            .from('households')
            .select('name, home_profile')
            .eq('id', targetHouseholdId)
            .single();

          if (error) throw error;
          if (!data) return null;
          return {
            name: data.name,
            homeProfile: data.home_profile,
          };
        },
        isCurrent,
      });

      if (!resolution || !isCurrent()) {
        return { status: 'stale', householdId: null };
      }

      setResolvedState({
        userId: requestedUserId,
        ...resolution,
        loadError: null,
      });
      return resolution.householdId
        ? { status: 'ready', householdId: resolution.householdId }
        : { status: 'none', householdId: null };
    } catch (error) {
      if (!isCurrent()) {
        return { status: 'stale', householdId: null };
      }

      console.error('Nie udało się pobrać danych gospodarstwa:', error);
      setResolvedState({
        userId: requestedUserId,
        householdId: null,
        householdName: null,
        onboardingComplete: false,
        loadError: getErrorMessage(error),
      });
      return { status: 'error', householdId: null };
    } finally {
      if (isCurrent()) setRefreshing(false);
    }
  }, [userId]);

  useEffect(() => {
    if (authLoading) return;

    let active = true;
    void Promise.resolve().then(() => {
      if (active) void refreshHousehold();
    });
    return () => {
      active = false;
      requestIdRef.current += 1;
    };
  }, [authLoading, refreshHousehold]);

  const stateMatchesUser = resolvedState?.userId === userId;
  const householdId = stateMatchesUser
    ? resolvedState.householdId
    : null;
  const householdName = stateMatchesUser
    ? resolvedState.householdName
    : null;
  const onboardingComplete = stateMatchesUser
    ? resolvedState.onboardingComplete
    : false;
  const loadError = stateMatchesUser ? resolvedState.loadError : null;

  const setCurrentHousehold = useCallback(
    (id: string) => {
      requestIdRef.current += 1;
      setResolvedState({
        userId,
        householdId: id,
        householdName: null,
        onboardingComplete: false,
        loadError: null,
      });
      setRefreshing(false);
    },
    [userId],
  );

  const clearHousehold = useCallback(() => {
    requestIdRef.current += 1;
    setResolvedState({
      userId,
      householdId: null,
      householdName: null,
      onboardingComplete: false,
      loadError: null,
    });
    setRefreshing(false);
  }, [userId]);

  return (
    <HouseholdContext.Provider
      value={{
        householdId,
        householdName,
        onboardingComplete,
        loading:
          authLoading ||
          refreshing ||
          !stateMatchesUser,
        loadError,
        refreshHousehold,
        setCurrentHousehold,
        clearHousehold,
      }}
    >
      {children}
    </HouseholdContext.Provider>
  );
}

export function useHousehold() {
  const context = useContext(HouseholdContext);

  if (!context) {
    throw new Error('useHousehold musi być użyty wewnątrz HouseholdProvider.');
  }

  return context;
}
