import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { Effect } from "effect";
import { boardRequest } from "../src/backend/agensh/board.ts";
import { closeBoardProcess } from "../src/backend/agensh/board-process.ts";

const root = resolve(".openbot-build/organization/beta7");
mkdirSync(root, { recursive: true });
const repo = mkdtempSync(join(root, "git-"));
const git = (...args) => execFileSync("git", ["-C", repo, ...args], { windowsHide: true, encoding: "utf8" }).trim();
git("init", "--initial-branch=main");
git("config", "user.name", "Fixture");
git("config", "user.email", "test@example.invalid");
const commit = (text) => {
  writeFileSync(join(repo, "sample.txt"), `${text}\n`);
  git("add", "sample.txt");
  git("commit", "-m", "Set sample");
  return git("rev-parse", "HEAD");
};
const base = commit("original");
const branch = (name, text) => {
  git("switch", "--quiet", "-c", `codex/${name}`, base);
  const head = commit(text);
  git("switch", "--quiet", "main");
  return head;
};
const a = branch("first", "merged");
const b = branch("second", "conflict");
writeFileSync(join(repo, "sample.txt"), "preserve uncommitted work\n");
const original = git("status", "--porcelain");
const channelId = randomUUID(),
  requestMessageId = randomUUID();
const call = (agent, action, input = {}, operation = randomUUID(), folders = [repo]) =>
  Effect.runPromise(
    boardRequest(
      { id: agent, channelId, requestMessageId, ownerAgentId: agent, blueprint: true, dependencies: [] },
      agent,
      agent,
      operation,
      action,
      input,
      {},
      { folders },
    ),
  );
const propose = (head, label) =>
  call("author", "patch", { commit: head, repository: 0, label, evidence: "verified sample file" });
const review = (receipt, head, verdict = "APPROVED", user = "other") =>
  call(user, "review", { receipt, commit: head, verdict, evidence: "verified diff" });
const check = (receipt, head, status, op) =>
  call("tester", "check", { receipt, commit: head, status, evidence: "checked expected output" }, op);
try {
  for (const actor of ["author", "other", "tester"]) assert.ok((await call(actor, "start")).accepted);
  assert.equal(
    (
      await call(
        "author",
        "patch",
        { repository: 0, commit: a, label: "no-root", evidence: "checked" },
        randomUUID(),
        [],
      )
    ).accepted,
    false,
  );
  const first = await propose(a, "unit");
  const pending = await propose(b, "other");
  assert.equal(first.merge, "awaiting-review");
  assert.equal((await review(first.label, a, "APPROVED", "author")).accepted, false);
  assert.equal((await review(first.label, b)).accepted, false);
  assert.equal((await review(first.label, a)).merge, "awaiting-check");
  assert.equal((await check(first.label, a, "failure")).merge, "awaiting-check");
  assert.equal((await review(first.label, a, "REQUEST_CHANGES")).merge, "awaiting-review");
  const op = randomUUID();
  assert.equal((await check(first.label, a, "success", op)).merge, "awaiting-review");
  assert.equal(git("branch", "--list", first.branch.slice(11)), "");
  const approved = await review(first.label, a);
  assert.equal(approved.merge, "merged");
  assert.equal(git("show", `${approved.branch}:sample.txt`), "merged");
  assert.equal(git("show", "-s", "--format=%P", approved.branch), `${base} ${a}`);
  await closeBoardProcess().pipe(Effect.runPromise);
  await check(first.label, a, "success", op);
  assert.equal(git("rev-parse", approved.branch), approved.merged);
  await review(pending.label, b);
  assert.equal((await check(pending.label, b, "success")).merge, "base-changed");
  const conflict = await propose(b, "revision");
  await check(conflict.label, b, "success");
  assert.equal((await review(conflict.label, b)).merge, "conflict");
  assert.equal(git("rev-parse", approved.branch), approved.merged);
  assert.equal(git("rev-parse", "HEAD"), base);
  assert.equal(git("status", "--porcelain"), original);
  assert.equal(readFileSync(join(repo, "sample.txt"), "utf8"), "preserve uncommitted work\n");
  const alias = approved.branch;
  assert.match(alias, /^refs\/heads\/codex\/openbot\/[0-9a-f]{20}$/);
  git("symbolic-ref", alias, "refs/heads/main");
  assert.equal((await propose(a, "redirect")).accepted, false);
  assert.equal(git("rev-parse", "HEAD"), base);
  git("update-ref", "--no-deref", alias, approved.merged);
  assert.equal(git("rev-parse", alias), approved.merged);
  const report = {
    isolated: true,
    branch: approved.branch,
    merged: approved.merged,
    parents: [base, a],
    selfReviewBlocked: true,
    wrongHashBlocked: true,
    failedCheckBlocked: true,
    withdrawal: true,
    replay: true,
    staleBase: true,
    conflict: true,
    workingTreePreserved: true,
  };
  writeFileSync(join(root, "merge.json"), JSON.stringify(report, null, 2));
  console.log(report);
} finally {
  await Effect.runPromise(closeBoardProcess());
}
