import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { rm } from "node:fs/promises";
import { join, resolve } from "node:path";
import { setImmediate as nextTurn } from "node:timers/promises";
import { Effect } from "effect";
import { GitHubConnectorService } from "../src/main/github-connector-service";
import { GitHubConnectorStore } from "../src/main/github-connector-store";

const out = resolve(import.meta.dirname, "../.openbot-build/github-repositories-concurrent");
mkdirSync(out, { recursive: true });
const root = mkdtempSync(join(out, "run-"));
const store = new GitHubConnectorStore(join(root, "store"), {
  encrypt: (value) => Buffer.from(value),
  decrypt: (value) => value.toString("utf8"),
});
const login = (label: string) =>
  Effect.runPromise(
    store.write({
      login: label,
      userId: 1,
      avatarUrl: null,
      accessToken: `fixture-${label}`,
      accessTokenExpiresAt: null,
      refreshToken: null,
      refreshTokenExpiresAt: null,
    }),
  );
let listing = 0;
let pages = 0;
let reading = 0;
let peak = 0;
let failing = false;
const suspended = Promise.withResolvers<void>();
const reached = Promise.withResolvers<void>();
let paused = false;
const all = Array.from({ length: 500 }, (_, index) => ({
  full_name: `owner/test-${(index * 197) % 500}`,
  private: index % 2 === 0,
}));
const expected = all.map((repo) => repo.full_name).sort((a, b) => a.localeCompare(b, "en", { sensitivity: "base" }));
const service = new GitHubConnectorService({
  app: { clientId: "sample", slug: "local" },
  apiUrl: "https://account.invalid",
  store,
  toolDirectory: join(root, "tools"),
  openExternal: async () => {
    throw new Error("Unexpected external action.");
  },
  fetch: async (url) => {
    const target = new URL(url);
    if (target.pathname === "/v1/github/installation-tokens") return Response.json({ installations: [] });
    if (target.pathname === "/v1/github/public-repositories") return Response.json({ repositories: [] });
    if (target.pathname === "/user/installations") {
      listing++;
      if (paused) {
        reached.resolve();
        await suspended.promise;
      }
      await nextTurn();
      if (failing) throw Object.assign(new Error("Offline fixture."), { code: "ERR_PROXY_CONNECTION_FAILED" });
      return Response.json({ installations: [{ id: 1 }] });
    }
    assert.equal(target.pathname, "/user/installations/1/repositories");
    pages++;
    reading++;
    peak = Math.max(peak, reading);
    const start = (Number(target.searchParams.get("page")) - 1) * 100;
    await nextTurn();
    reading--;
    return Response.json({ total_count: all.length, repositories: all.slice(start, start + 100) });
  },
});
const read = () => Effect.runPromise(service.repositories());
try {
  await login("one");
  const runs = [];
  for (const readers of [2, 8, 2, 8, 2, 8]) {
    const count = listing;
    const previous = pages;
    const start = performance.now();
    const requests = Array.from({ length: readers }, () => read());
    const heartbeat = nextTurn().then(() => performance.now() - start);
    const results = await Promise.all(requests);
    assert.equal(peak, 2);
    const elapsed = performance.now() - start;
    runs.push({ readers, requests: listing - count, pages: pages - previous, ms: elapsed, gap: await heartbeat });
    for (const answer of results) {
      assert.equal(answer.total, 500);
      assert.deepEqual(
        answer.repositories.map((row) => row.fullName),
        expected,
      );
    }
  }
  failing = true;
  const failures = await Promise.allSettled([read(), read()]);
  assert.ok(failures.every((result) => result.status === "rejected"));
  failing = false;
  assert.equal((await read()).total, 500);
  paused = true;
  const old = read();
  await reached.promise;
  await Effect.runPromise(service.disconnect(false));
  const pagesAtDisconnect = pages;
  paused = false;
  assert.equal((await read()).total, 0);
  suspended.resolve();
  const stale = (await old).total;
  assert.equal(pages, pagesAtDisconnect);
  await login("two");
  assert.equal((await read()).total, 500);
  writeFileSync(join(out, "report.json"), JSON.stringify({ runs, stale }, null, 2));
  process.stdout.write(`${JSON.stringify({ runs, stale })}\n`);
  assert.equal(stale, 0, "A disconnected account returned stale repositories.");
  assert.ok(runs.every((run) => run.requests === 1 && run.pages === 5));
} finally {
  suspended.resolve();
  await Effect.runPromise(service.dispose());
  await rm(root, { recursive: true, force: true, maxRetries: 5 });
}
