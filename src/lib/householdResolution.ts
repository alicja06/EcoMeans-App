export interface HouseholdMembership {
  householdId: string;
}

export interface HouseholdRecord {
  name: string | null;
  homeProfile: unknown;
}

export interface HouseholdResolution {
  householdId: string | null;
  householdName: string | null;
  onboardingComplete: boolean;
}

export interface HouseholdResolutionDependencies {
  findMembership(userId: string): Promise<HouseholdMembership | null>;
  findHousehold(householdId: string): Promise<HouseholdRecord | null>;
  isCurrent(): boolean;
}

const noHousehold: HouseholdResolution = {
  householdId: null,
  householdName: null,
  onboardingComplete: false,
};

export function isMissingSingleRowError(error: unknown): boolean {
  if (
    typeof error !== 'object' ||
    error === null ||
    !('code' in error) ||
    error.code !== 'PGRST116' ||
    !('details' in error) ||
    typeof error.details !== 'string'
  ) {
    return false;
  }

  return /contains 0 rows/i.test(error.details);
}

export function isCurrentHouseholdRequest(
  requestId: number,
  latestRequestId: number,
  requestKey: string | null,
  currentKey: string | null,
): boolean {
  return requestId === latestRequestId && requestKey === currentKey;
}

function toResolution(
  householdId: string,
  household: HouseholdRecord,
): HouseholdResolution {
  const homeProfile = household.homeProfile as {
    onboardingComplete?: unknown;
  } | null;

  return {
    householdId,
    householdName: household.name?.trim() || 'Moje gospodarstwo',
    onboardingComplete: homeProfile?.onboardingComplete === true,
  };
}

export async function resolveHouseholdForUser(
  userId: string,
  dependencies: HouseholdResolutionDependencies,
): Promise<HouseholdResolution | null> {
  const membership = await dependencies.findMembership(userId);
  if (!dependencies.isCurrent()) return null;
  if (!membership) return noHousehold;

  let household: HouseholdRecord | null;
  try {
    household = await dependencies.findHousehold(membership.householdId);
  } catch (error) {
    if (!dependencies.isCurrent()) return null;
    if (!isMissingSingleRowError(error)) throw error;

    const refreshedMembership = await dependencies.findMembership(userId);
    if (!dependencies.isCurrent()) return null;
    if (!refreshedMembership) return noHousehold;

    if (refreshedMembership.householdId === membership.householdId) {
      throw new Error(
        'Household membership exists but its household record is missing.',
      );
    }

    household = await dependencies.findHousehold(
      refreshedMembership.householdId,
    );
    if (!dependencies.isCurrent()) return null;
    if (!household) {
      throw new Error(
        'Household membership points to a missing household record.',
      );
    }

    return toResolution(refreshedMembership.householdId, household);
  }

  if (!dependencies.isCurrent()) return null;
  if (!household) {
    throw new Error('The household query returned no record.');
  }

  return toResolution(membership.householdId, household);
}
