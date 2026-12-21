import { createRequire } from "node:module";
import { SKILL_DESCRIPTION_MAX_LENGTH } from "@openbot/contracts/ipc";
import { isDynamicRecord } from "@openbot/contracts/runtime-values";
import { readSkillFrontmatter as readOriginal } from "./skill-frontmatter";

type NativeReader = (text: string, slug: string) => unknown;

function nativeBinding(bindings: unknown): NativeReader | undefined {
  if (!isDynamicRecord(bindings)) return;
  const read = bindings.readSkillFrontmatter;
  if (typeof read === "function") return (text, slug) => read(text, slug);
}

function loadReader(): NativeReader | undefined {
  if (process.env.RUST_ANYTHING_UNIT_SKILL_FRONTMATTER === "original") return;
  try {
    return nativeBinding(createRequire(import.meta.url)("../../rust/skill-frontmatter-rs/index.cjs"));
  } catch {
    return;
  }
}

const nativeReader = loadReader();
const plainHeader =
  /^\uFEFF?---\r?\nname: +[\p{L}\p{N}_.-]+\r?\ndescription: +[\p{L}\p{N}][^\r\n\u0085\u2028\u2029]*\r?\n---(?:\r?\n|$)/u;

export function readSkillFrontmatter(text: string, slug: string): ReturnType<typeof readOriginal> {
  const header = nativeReader && plainHeader.exec(text)?.[0];
  if (header && nativeReader) {
    try {
      const value = nativeReader(header, slug);
      if (
        isDynamicRecord(value) &&
        value.problem === undefined &&
        typeof value.description === "string" &&
        value.description.length > 0 &&
        value.description.length <= SKILL_DESCRIPTION_MAX_LENGTH
      )
        return { description: value.description };
    } catch {
      return readOriginal(text, slug);
    }
  }
  return readOriginal(text, slug);
}
