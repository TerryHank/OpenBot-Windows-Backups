import hashlib
import os
import re
import subprocess
from pathlib import Path

from skills.library.peer_review import review_status

OBJECT = re.compile(r"(?:[0-9a-f]{40}|[0-9a-f]{64})")


class IntegrationError(ValueError):
    pass


def git(repo, *args, allowed=(0,)):
    env = {k: v for k, v in os.environ.items() if not k.upper().startswith("GIT_")}
    env.update(
        GIT_TERMINAL_PROMPT="0",
        GIT_NO_LAZY_FETCH="1",
        GIT_NO_REPLACE_OBJECTS="1",
        GIT_AUTHOR_NAME="OpenBot integration",
        GIT_COMMITTER_NAME="OpenBot integration",
        GIT_AUTHOR_EMAIL="integration@openbot.invalid",
        GIT_COMMITTER_EMAIL="integration@openbot.invalid",
    )
    try:
        result = subprocess.run(
            ["git", "-C", str(repo), "-c", "core.fsmonitor=false", *args],
            stdin=subprocess.DEVNULL,
            stdout=subprocess.PIPE,
            stderr=subprocess.DEVNULL,
            timeout=10,
            env=env,
            check=False,
            creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
        )
    except (subprocess.TimeoutExpired, OSError) as error:
        raise IntegrationError(
            "Local Git is unavailable or did not respond."
        ) from error
    if result.returncode not in allowed:
        raise IntegrationError("The local Git operation failed.")
    return result.returncode, result.stdout.decode("utf-8", "replace").strip()


def location(command, index):
    folders = command.get("repositories", [])
    if index < 0 or index >= len(folders):
        raise IntegrationError("Select a Git root from the current channel folders.")
    repo = Path(folders[index]).resolve(strict=True)
    if Path(git(repo, "rev-parse", "--show-toplevel")[1]).resolve() != repo:
        raise IntegrationError("The shared folder must be the repository root.")
    key = hashlib.sha256((command["channel"] + "\0" + str(repo)).encode()).hexdigest()
    return repo, key, "refs/heads/codex/openbot/" + key[:20]


def tip(repo, ref):
    if (
        ref != "HEAD"
        and not git(repo, "symbolic-ref", "--quiet", ref, allowed=(0, 1))[0]
    ):
        raise IntegrationError("The target must be a direct integration branch.")
    code, value = git(repo, "rev-parse", "--verify", "--quiet", ref, allowed=(0, 1))
    if not code and not OBJECT.fullmatch(value):
        raise IntegrationError("Invalid integration ref.")
    return value if not code else None


def propose(db, command, record):
    args = command["args"]
    repo, key, ref = location(command, args["repository"])
    commit = args["commit"]
    if (
        not OBJECT.fullmatch(commit)
        or git(repo, "cat-file", "-t", commit)[1] != "commit"
    ):
        raise IntegrationError("Supply a full local commit ID.")
    target = tip(repo, ref)
    base = target or tip(repo, "HEAD")
    if (
        not base
        or len(base) != len(commit)
        or not git(repo, "merge-base", base, commit)[1]
    ):
        raise IntegrationError("The candidate has no shared history with the target.")
    if not git(repo, "merge-base", "--is-ancestor", commit, base, allowed=(0, 1))[0]:
        raise IntegrationError("The candidate is already included.")
    receipt = record(
        "PATCH_SUMMARY",
        f"files={commit} | evidence={args['evidence']}",
        args["label"],
        args["evidence"],
    )
    db.execute(
        "INSERT INTO proposals(patch,folder,root,base,head,branch,existed,state) VALUES(?,?,?,?,?,?,?,?)",
        (
            int(receipt[1:]),
            args["repository"],
            key,
            base,
            commit,
            ref,
            int(target is not None),
            "awaiting-review",
        ),
    )
    return {
        "label": receipt,
        "branch": ref,
        "commit": commit,
        "base": base,
        "merge": "awaiting-review",
    }


def integrate(db, command, patch):
    item = db.execute(
        "SELECT p.*,n.author,n.label FROM proposals p JOIN notes n ON n.id=p.patch WHERE p.patch=?",
        (patch,),
    ).fetchone()
    if not item:
        return None
    if item["merged"]:
        return "merged"
    author = item["author"]
    if db.execute(
        "SELECT 1 FROM notes WHERE id>? AND label=? AND author=? AND kind IN ('PATCH_SUMMARY','FAIL')",
        (patch, item["label"], author),
    ).fetchone():
        return "superseded"
    reviews = []
    check = None
    for row in db.execute(
        "SELECT * FROM decisions WHERE patch=? ORDER BY id", (patch,)
    ):
        if row["kind"] == "review":
            reviews.append(
                {
                    "id": row["id"],
                    "user": {"login": row["actor"]},
                    "state": row["state"],
                }
            )
        else:
            check = row
    latest = {r["user"]["login"]: r["state"] for r in reviews}
    if (
        "REQUEST_CHANGES" in latest.values()
        or review_status(["patch"], reviews, author, ["**"])[0] != "success"
    ):
        return "awaiting-review"
    if not check or check["state"] != "success":
        return "awaiting-check"
    repo, key, ref = location(command, item["folder"])
    if key != item["root"] or ref != item["branch"]:
        return "repository-changed"
    base, head = item["base"], item["head"]
    current = tip(repo, ref)
    if (
        current
        and git(repo, "show", "-s", "--format=%P", current)[1] == f"{base} {head}"
    ):
        db.execute("UPDATE proposals SET merged=? WHERE patch=?", (current, patch))
        return "merged"
    if (
        current != base
        if item["existed"]
        else current is not None or tip(repo, "HEAD") != base
    ):
        return "base-changed"
    if f"branch {ref}" in git(repo, "worktree", "list", "--porcelain")[1].splitlines():
        return "checked-out"
    conflict, tree = git(
        repo, "merge-tree", "--write-tree", "--no-messages", base, head, allowed=(0, 1)
    )
    if conflict or not OBJECT.fullmatch(tree):
        return "conflict"
    if git(repo, "diff", "--no-ext-diff", "--check", base, tree, allowed=(0, 1, 2))[0]:
        return "diff-check-failed"
    merged = git(
        repo,
        "commit-tree",
        tree,
        "-p",
        base,
        "-p",
        head,
        "-m",
        f"Integrate reviewed channel change G{patch}",
    )[1]
    if not OBJECT.fullmatch(merged):
        raise IntegrationError("No merge commit.")
    git(repo, "update-ref", "--no-deref", ref, merged, current or "0" * len(base))
    db.execute("UPDATE proposals SET merged=? WHERE patch=?", (merged, patch))
    return "merged"
