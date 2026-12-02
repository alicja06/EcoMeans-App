import assert from 'node:assert/strict';
import { Buffer } from 'node:buffer';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import ts from 'typescript';

const source = await readFile(
  new URL('./accountDeletionLifecycle.ts', import.meta.url),
  'utf8',
);
const compiled = ts.transpileModule(source, {
  compilerOptions: {
    module: ts.ModuleKind.ES2022,
    target: ts.ScriptTarget.ES2022,
  },
}).outputText;
const {
  describeAccountDeletionError,
  finalizeAccountDeletionIfCompleted,
  recoverAccountDeletionAfterRestart,
} = await import(
  `data:text/javascript;base64,${Buffer.from(compiled).toString('base64')}`
);

const operation = {
  userId: 'user-a',
  operationId: 'operation-a',
  secret: 'secret-a',
};

function makeDependencies(overrides = {}) {
  const events = [];
  const dependencies = {
    checkStatus: async () => {
      events.push('status');
      return 'completed';
    },
    signOutLocally: async () => {
      events.push('signOut');
    },
    clearRecoveryHint: async (userId) => {
      events.push(`clearHint:${userId}`);
    },
    clearOperation: async (userId) => {
      events.push(`clearOperation:${userId}`);
    },
    ...overrides,
  };

  return { dependencies, events };
}

test('completed direct deletion signs out before clearing recovery data', async () => {
  const { dependencies, events } = makeDependencies();

  assert.equal(
    await finalizeAccountDeletionIfCompleted(operation, dependencies),
    'completed',
  );
  assert.deepEqual(events, [
    'status',
    'signOut',
    'clearHint:user-a',
    'clearOperation:user-a',
  ]);
});

test('a recovered completed deletion follows the same finalization path', async () => {
  const { dependencies, events } = makeDependencies();

  const status = await recoverAccountDeletionAfterRestart('user-a', {
    loadOperation: async (userId) => {
      events.push(`load:${userId}`);
      return operation;
    },
    finalize: (recoveredOperation) =>
      finalizeAccountDeletionIfCompleted(recoveredOperation, dependencies),
  });

  assert.equal(status, 'completed');
  assert.equal(events[0], 'load:user-a');
  assert.equal(events[1], 'status');
  assert.equal(events[2], 'signOut');
  assert.equal(events.at(-1), 'clearOperation:user-a');
});

test('a recovery operation read error does not sign out or clear stored data', async () => {
  const { dependencies, events } = makeDependencies();

  await assert.rejects(
    recoverAccountDeletionAfterRestart('user-a', {
      loadOperation: async () => {
        events.push('load');
        throw new Error('secure storage unavailable');
      },
      finalize: (recoveredOperation) =>
        finalizeAccountDeletionIfCompleted(
          recoveredOperation,
          dependencies,
        ),
    }),
    /secure storage unavailable/,
  );
  assert.deepEqual(events, ['load']);
});

test('startup recovery stays inactive when the user has no saved operation', async () => {
  let finalizationCount = 0;
  const status = await recoverAccountDeletionAfterRestart('user-a', {
    loadOperation: async () => null,
    finalize: async () => {
      finalizationCount += 1;
      return 'completed';
    },
  });

  assert.equal(status, null);
  assert.equal(finalizationCount, 0);
});

test('pending status does not sign out or clear recovery data', async () => {
  const { dependencies, events } = makeDependencies({
    checkStatus: async () => {
      events.push('status');
      return 'pending';
    },
  });

  assert.equal(
    await finalizeAccountDeletionIfCompleted(operation, dependencies),
    'pending',
  );
  assert.deepEqual(events, ['status']);
});

test('status lookup errors preserve the operation and recovery hint', async () => {
  const { dependencies, events } = makeDependencies({
    checkStatus: async () => {
      events.push('status');
      throw new Error('network unavailable');
    },
  });

  await assert.rejects(
    finalizeAccountDeletionIfCompleted(operation, dependencies),
    /network unavailable/,
  );
  assert.deepEqual(events, ['status']);
});

test('local sign-out errors preserve the operation and recovery hint', async () => {
  const { dependencies, events } = makeDependencies({
    signOutLocally: async () => {
      events.push('signOut');
      throw new Error('local sign-out failed');
    },
  });

  await assert.rejects(
    finalizeAccountDeletionIfCompleted(operation, dependencies),
    /local sign-out failed/,
  );
  assert.deepEqual(events, ['status', 'signOut']);
});

test('an unavailable operation response is shown without discarding recovery data', async () => {
  const message = await describeAccountDeletionError({
    context: new Response(
      JSON.stringify({
        code: 'OPERATION_NOT_AVAILABLE',
        error: 'Operation not found or unavailable.',
      }),
      { status: 404 },
    ),
  });

  assert.match(message, /HTTP 404, OPERATION_NOT_AVAILABLE/);
  assert.match(message, /operacja została zachowana/i);
});

test('a status service failure includes its safe response code', async () => {
  const message = await describeAccountDeletionError({
    context: new Response(
      JSON.stringify({ code: 'STATUS_LOOKUP_FAILED' }),
      { status: 503 },
    ),
  });

  assert.match(message, /HTTP 503, STATUS_LOOKUP_FAILED/);
  assert.match(message, /ponów sprawdzenie/i);
});
