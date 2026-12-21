import type { BigIntStats } from "node:fs";
import { readdir, readFile, stat } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import { HOME_SKILL_ID_PREFIX } from "@openbot/contracts/ipc";
import { Effect, Option, Schema } from "effect";
import { readSkillFrontmatter } from "./skill-frontmatter-reader";

export const HOME_SKILL_FOLDER = ".agents/skills";
const MAX_HOME_SKILLS = 200;
export const SKILL_OWNERSHIP_MARKER = ".openbot-managed.json";
const MAX_SKILL_FILE_BYTES = 256 * 1024;
const SKILL_READ_CONCURRENCY = 16;

export interface HomeSkill {
  slug: string;
  description: string;
  directory: string;
  file: string;
}

class HomeSkillReadFailed extends Schema.TaggedError<HomeSkillReadFailed>()("HomeSkillReadFailed", {
  cause: Schema.Defect(),
}) {}

const optionalRead = <A>(operation: () => Promise<A>) =>
  Effect.tryPromise({ try: operation, catch: (cause) => new HomeSkillReadFailed({ cause }) }).pipe(Effect.option);

export function homeSkillRoot(home = homedir()): string {
  return join(home, HOME_SKILL_FOLDER);
}

function isHomeSkillSlug(slug: string): boolean {
  return slug !== "" && slug !== "." && slug !== ".." && !/[/\\\0]/u.test(slug);
}

export function homeSkillTagId(slug: string): string {
  return `${HOME_SKILL_ID_PREFIX}${slug}`;
}

export function homeSkillTagSlug(id: string): string | null {
  if (!id.startsWith(HOME_SKILL_ID_PREFIX)) return null;
  const slug = id.slice(HOME_SKILL_ID_PREFIX.length);
  return isHomeSkillSlug(slug) ? slug : null;
}

interface SkillFile {
  directory: string;
  file: string;
  slug: string;
  info: BigIntStats;
}

const skillFiles = Effect.fn("HomeSkills.files")(function* (root: string) {
  const entries = yield* optionalRead(() => readdir(root));
  if (Option.isNone(entries)) return [];
  const candidates = yield* Effect.forEach(
    entries.value.filter((entry) => !entry.startsWith(".")).sort(),
    (slug) =>
      optionalRead(async () => {
        const directory = join(root, slug);
        const file = join(directory, "SKILL.md");
        const info = await stat(file, { bigint: true });
        return info.isFile() ? { directory, file, slug, info } : null;
      }),
    { concurrency: SKILL_READ_CONCURRENCY },
  );
  return candidates.flatMap((entry) => (Option.isSome(entry) && entry.value ? [entry.value] : []));
});

export const skillFolderNames = Effect.fn("HomeSkills.folderNames")(function* (directory: string) {
  return new Set((yield* skillFiles(directory)).map((entry) => entry.slug));
});

export const userSkillFolderNames = Effect.fn("HomeSkills.userFolderNames")(function* (directory: string) {
  const names: string[] = [];
  for (const name of yield* skillFolderNames(directory)) {
    if (name.includes(".openbot-")) continue;
    const marker = yield* optionalRead(() => stat(join(directory, name, SKILL_OWNERSHIP_MARKER)));
    if (Option.isNone(marker)) names.push(name);
  }
  return names;
});

interface SkillMetadata {
  info: BigIntStats;
  description: string | undefined;
}

let previousSkills = new Map<string, SkillMetadata>();

function sameFile(left: BigIntStats, right: BigIntStats): boolean {
  return (
    left.ino === right.ino &&
    left.dev === right.dev &&
    left.size === right.size &&
    left.mtimeNs === right.mtimeNs &&
    left.ctimeNs === right.ctimeNs
  );
}

const describeSkill = Effect.fn("HomeSkills.describe")(function* ({ file, slug, info }: SkillFile) {
  const text = yield* optionalRead(() => readFile(file));
  if (Option.isNone(text) || text.value.length > MAX_SKILL_FILE_BYTES) return;
  const checked = readSkillFrontmatter(text.value.toString("utf8"), slug);
  return { info, description: checked.problem === undefined ? checked.description : undefined };
});

export const listHomeSkills = Effect.fn("HomeSkills.list")(function* () {
  const files = (yield* skillFiles(homeSkillRoot())).slice(0, MAX_HOME_SKILLS);
  const next = new Map<string, SkillMetadata>();
  const changed: SkillFile[] = [];
  for (const entry of files) {
    if (entry.info.size > MAX_SKILL_FILE_BYTES) continue;
    const cached = previousSkills.get(entry.file);
    if (cached && sameFile(cached.info, entry.info)) next.set(entry.file, cached);
    else changed.push(entry);
  }
  const descriptions = yield* Effect.forEach(changed, describeSkill, { concurrency: SKILL_READ_CONCURRENCY });
  for (const [index, entry] of changed.entries()) {
    const metadata = descriptions[index];
    if (metadata) next.set(entry.file, metadata);
  }
  previousSkills = next;
  const skills: HomeSkill[] = [];
  for (const { directory, file, slug } of files) {
    const description = next.get(file)?.description;
    if (description !== undefined) skills.push({ slug, description, directory, file });
  }
  return skills;
});
