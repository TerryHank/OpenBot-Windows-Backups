import { existsSync, realpathSync } from "node:fs";
import { win32 } from "node:path";

const previous = "D:\\Workspace\\2026-12-15\\new-chat\\work\\OBLab\\personal-20261217\\home\\.pi\\agent\\sessions";

export function installedPiSession(value: string | null): string | null {
  if (!value || process.platform !== "win32") return value;
  const root = process.env.OPENBOT_LOCAL_ROOT;
  if (!root) return value;
  const relative = win32.relative(previous, value);
  if (!relative || relative.startsWith("..") || win32.isAbsolute(relative) || win32.extname(relative) !== ".jsonl")
    return value;
  const base = win32.join(root, "profile", "home", ".pi", "agent", "sessions");
  const target = win32.resolve(base, relative);
  const inside = win32.relative(base, target);
  if (inside.startsWith("..") || win32.isAbsolute(inside) || !existsSync(target)) return value;
  try {
    const resolved = win32.relative(realpathSync.native(base), realpathSync.native(target));
    if (resolved.startsWith("..") || win32.isAbsolute(resolved)) return value;
  } catch {
    return value;
  }
  return target;
}
