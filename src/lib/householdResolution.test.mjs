import assert from 'node:assert/strict';
import { Buffer } from 'node:buffer';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import ts from 'typescript';

const source = await readFile(
  new URL('./householdResolution.ts', import.meta.url),
  'utf8',
);
const compiled = ts.transpileModule(source, {
  compilerOptions: {
    module: ts.ModuleKind.ES2022,
    target: ts.ScriptTarget.ES2022,
  },
}).outputText;
const {
  isCurrentHouseholdRequest,
  resolveHouseholdForUser,
} = await import(
  `data:text/javascript;base64,${Buffer.from(compiled).toString('base64')}`
);

test('missing membership resolves to no household without hiding query errors', async () => {
  let householdQueries = 0;
  const result = await resolveHouseholdForUser('user-a', {
    findMembership: async () => null,
    findHousehold: async () => {
      householdQueries += 1;
      return null;
    },
    isCurrent: () => true,
  });

  assert.deepEqual(result, {
    householdId: null,
    householdName: null,
    onboardingComplete: false,
  });
  assert.equal(householdQueries, 0);
});

test('a deleted membership discovered after a zero-row household result resolves as absent', async () => {
  let membershipReads = 0;
  const result = await resolveHouseholdForUser('user-a', {
    findMembership: async () => {
      membershipReads += 1;
      return membershipReads === 1 ? { householdId: 'house-a' } : null;
    },
    findHousehold: async () => {
      throw {
        code: 'PGRST116',
        details: 'The result contains 0 rows',
      };
    },
    isCurrent: () => true,
  });

  assert.deepEqual(result, {
    householdId: null,
    householdName: null,
    onboardingComplete: false,
  });
});

test('a membership that still points to a missing household is an inconsistency', async () => {
  await assert.rejects(
    resolveHouseholdForUser('user-a', {
      findMembership: async () => ({ householdId: 'house-a' }),
      findHousehold: async () => {
        throw {
          code: 'PGRST116',
          details: 'The result contains 0 rows',
        };
      },
      isCurrent: () => true,
    }),
    /membership exists but its household record is missing/i,
  );
});

test('a resolved household exposes its trimmed name with a safe fallback', async () => {
  async function resolveHousehold(name) {
    return resolveHouseholdForUser('user-a', {
      findMembership: async () => ({ householdId: 'house-a' }),
      findHousehold: async () => ({
        name,
        homeProfile: { onboardingComplete: true },
      }),
      isCurrent: () => true,
    });
  }

  assert.equal((await resolveHousehold('  Rodzinny dom  ')).householdName, 'Rodzinny dom');
  assert.equal((await resolveHousehold('   ')).householdName, 'Moje gospodarstwo');
});

test('a delayed response for a previous user is discarded', async () => {
  let current = true;
  let resolveMembership;
  const membershipPromise = new Promise((resolve) => {
    resolveMembership = resolve;
  });

  const resolutionPromise = resolveHouseholdForUser('user-a', {
    findMembership: () => membershipPromise,
    findHousehold: async () => ({
      name: 'Dom A',
      homeProfile: { onboardingComplete: true },
    }),
    isCurrent: () => current,
  });

  current = false;
  resolveMembership({ householdId: 'house-a' });

  assert.equal(await resolutionPromise, null);
  assert.equal(
    isCurrentHouseholdRequest(1, 2, 'user-a:house-a', 'user-b:house-b'),
    false,
  );
});
