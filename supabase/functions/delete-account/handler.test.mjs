import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import ts from "typescript";

const source = await readFile(new URL("./handler.ts", import.meta.url), "utf8");
const compiled = ts.transpileModule(source, {
  compilerOptions: {
    module: ts.ModuleKind.ES2022,
    target: ts.ScriptTarget.ES2022,
  },
}).outputText;
const { handleDeleteAccountRequest } = await import(
  `data:text/javascript;base64,${Buffer.from(compiled).toString("base64")}`
);

const userId = "c0a80101-0000-4000-8000-000000000001";
const otherUserId = "c0a80101-0000-4000-8000-000000000002";
const operationId = "c0a80101-0000-4000-8000-000000000003";
const secret = "a".repeat(64);

function makeRequest(action = "delete", options = {}) {
  const body = {
    action,
    userId: options.userId ?? userId,
    operationId: options.operationId ?? operationId,
    secret: options.secret ?? secret,
  };

  return new Request("https://example.test/delete-account", {
    method: "POST",
    headers: options.authorization
      ? { Authorization: options.authorization }
      : undefined,
    body: JSON.stringify(body),
  });
}

function makeDependencies(overrides = {}) {
  let status = "pending";
  let exists = true;
  const dependencies = {
    authenticate: async () => ({ id: userId }),
    prepare: async () => status,
    getStatus: async () => status,
    accountExists: async () => exists,
    deleteUser: async () => {
      exists = false;
      status = "completed";
    },
    ...overrides,
  };

  return {
    dependencies,
    setStatus(value) {
      status = value;
    },
    setExists(value) {
      exists = value;
    },
  };
}

async function send(request, dependencies) {
  return handleDeleteAccountRequest(request, async () => dependencies);
}

async function responseJson(response) {
  return response.json();
}

test("deletion completes only after Auth removal and terminal status are confirmed", async () => {
  const { dependencies } = makeDependencies();
  const response = await send(
    makeRequest("delete", { authorization: "Bearer session" }),
    dependencies,
  );

  assert.equal(response.status, 200);
  assert.deepEqual(await responseJson(response), {
    status: "completed",
    deleted: true,
    retryable: false,
  });
});

test("deletion without a session is rejected", async () => {
  const { dependencies } = makeDependencies({
    authenticate: async () => null,
  });
  const response = await send(makeRequest(), dependencies);

  assert.equal(response.status, 401);
});

test("deletion cannot target a different authenticated account", async () => {
  let deletions = 0;
  const { dependencies } = makeDependencies({
    authenticate: async () => ({ id: otherUserId }),
    deleteUser: async () => {
      deletions += 1;
    },
  });
  const response = await send(
    makeRequest("delete", { authorization: "Bearer other-user-session" }),
    dependencies,
  );

  assert.equal(response.status, 403);
  assert.equal(deletions, 0);
});

test("a wrong secret cannot read operation status", async () => {
  const { dependencies } = makeDependencies({
    getStatus: async () => {
      throw Object.assign(new Error(), { code: "42501" });
    },
  });
  const response = await send(
    makeRequest("status", { secret: "b".repeat(64) }),
    dependencies,
  );

  assert.equal(response.status, 404);
  assert.equal((await responseJson(response)).code, "OPERATION_NOT_AVAILABLE");
});

test("a wrong secret cannot delete an account", async () => {
  let deletions = 0;
  const { dependencies } = makeDependencies({
    prepare: async () => {
      throw Object.assign(new Error(), { code: "42501" });
    },
    getStatus: async () => {
      throw Object.assign(new Error(), { code: "42501" });
    },
    deleteUser: async () => {
      deletions += 1;
    },
  });
  const response = await send(
    makeRequest("delete", {
      secret: "b".repeat(64),
      authorization: "Bearer session",
    }),
    dependencies,
  );

  assert.equal(response.status, 409);
  assert.equal(deletions, 0);
});

test("a session verification failure does not block status lookup", async () => {
  let statusLookups = 0;

  const { dependencies } = makeDependencies({
    authenticate: async () => {
      throw Object.assign(new Error(), { code: "AUTH_UNAVAILABLE" });
    },
    getStatus: async () => {
      statusLookups += 1;
      return "completed";
    },
    accountExists: async () => false,
  });

  const response = await send(
    makeRequest("status", { authorization: "Bearer expired-session" }),
    dependencies,
  );

  assert.equal(response.status, 200);
  assert.equal((await responseJson(response)).status, "completed");
  assert.equal(statusLookups, 1);
});

test("invalid operation credentials cannot retrieve deletion status", async () => {
  let statusLookups = 0;

  const { dependencies } = makeDependencies({
    getStatus: async () => {
      statusLookups += 1;
      throw Object.assign(new Error(), { code: "42501" });
    },
  });

  const response = await send(
    makeRequest("status", { authorization: "Bearer session" }),
    dependencies,
  );

  assert.equal(response.status, 404);
  assert.deepEqual(await responseJson(response), {
    error: "Operation not found or unavailable.",
    code: "OPERATION_NOT_AVAILABLE",
    retryable: false,
  });
  assert.equal(statusLookups, 1);
});

test("repeating the same deletion request returns its confirmed result", async () => {
  const { dependencies } = makeDependencies();
  const request = () =>
    makeRequest("delete", { authorization: "Bearer session" });

  const firstResponse = await send(request(), dependencies);
  const secondResponse = await send(request(), dependencies);

  assert.equal(firstResponse.status, 200);
  assert.equal(secondResponse.status, 200);
  assert.equal((await responseJson(secondResponse)).status, "completed");
});

test("dependency failures return explicit errors rather than an unknown status", async () => {
  const response = await handleDeleteAccountRequest(
    makeRequest("status"),
    async () => {
      throw Object.assign(new Error(), { code: "RPC_UNAVAILABLE" });
    },
  );

  assert.equal(response.status, 500);
  assert.deepEqual(await responseJson(response), {
    error: "Account deletion request failed.",
    code: "REQUEST_FAILED",
    retryable: true,
  });
});

test("an RPC failure does not proceed with an unverified operation", async () => {
  let deletions = 0;
  const { dependencies } = makeDependencies({
    prepare: async () => {
      throw Object.assign(new Error(), { code: "08006" });
    },
    getStatus: async () => {
      throw Object.assign(new Error(), { code: "08006" });
    },
    deleteUser: async () => {
      deletions += 1;
    },
  });
  const response = await send(
    makeRequest("delete", { authorization: "Bearer session" }),
    dependencies,
  );

  assert.equal(response.status, 503);
  assert.equal(deletions, 0);
});

test("an Auth deletion error cannot be reported as completed while pending", async () => {
  const { dependencies } = makeDependencies({
    deleteUser: async () => {
      throw Object.assign(new Error(), { code: "AUTH_UNAVAILABLE" });
    },
  });
  const response = await send(
    makeRequest("delete", { authorization: "Bearer session" }),
    dependencies,
  );

  assert.equal(response.status, 503);
  assert.equal((await responseJson(response)).code, "AUTH_DELETE_FAILED");
});

test("an Auth error is reconciled if the database confirms deletion completed", async () => {
  const { dependencies } = makeDependencies({
    deleteUser: async () => {
      throw Object.assign(new Error(), { code: "AUTH_UNAVAILABLE" });
    },
    getStatus: async () => "completed",
    accountExists: async () => false,
  });
  const response = await send(
    makeRequest("delete", { authorization: "Bearer session" }),
    dependencies,
  );

  assert.equal(response.status, 200);
  assert.equal((await responseJson(response)).status, "completed");
});

test("a restarted client can verify a completed operation without deleting again", async () => {
  let deletions = 0;
  const { dependencies } = makeDependencies({
    getStatus: async () => "completed",
    accountExists: async () => false,
    deleteUser: async () => {
      deletions += 1;
    },
  });
  const response = await send(makeRequest("status"), dependencies);

  assert.equal(response.status, 200);
  assert.equal((await responseJson(response)).status, "completed");
  assert.equal(deletions, 0);
});

test("a completed database row is not enough while the Auth user still exists", async () => {
  const { dependencies } = makeDependencies({
    getStatus: async () => "completed",
    accountExists: async () => true,
  });
  const response = await send(makeRequest("status"), dependencies);

  assert.equal(response.status, 503);
  assert.equal((await responseJson(response)).status, undefined);
});
