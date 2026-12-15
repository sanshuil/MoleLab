#!/bin/bash
# Bring this checkout up to date with upstream Mole (tw93/Mole), then rebuild
# and re-check the GUI against it.
#
#   ./gui/sync-upstream.sh           show what upstream has that this checkout lacks
#   ./gui/sync-upstream.sh --apply   merge it, rebuild Mole's Go tools, run the GUI tests
#
# It never deletes, resets, stashes or force-updates anything, and never pushes.
# The merge refuses to start when tracked files have local changes.
set -euo pipefail

cd "$(dirname "$0")/.."
git remote get-url upstream > /dev/null 2>&1 || {
    echo "No 'upstream' remote. Add it with: git remote add upstream git@github.com:tw93/Mole.git" >&2
    exit 1
}
branch=$(git rev-parse --abbrev-ref HEAD)

git fetch upstream main
behind=$(git rev-list --count HEAD..upstream/main)
if [[ "$behind" -eq 0 ]]; then
    echo "Already up to date with upstream Mole."
    exit 0
fi

echo "upstream Mole has $behind new commit(s) for '$branch':"
git log --oneline HEAD..upstream/main
echo
echo "Files the GUI depends on that changed upstream:"
git diff --stat HEAD...upstream/main -- \
    mole bin/clean.sh bin/uninstall.sh bin/history.sh \
    lib/core/log.sh lib/core/history.sh lib/clean/app_caches.sh \
    cmd/analyze/json.go cmd/analyze/oplog.go cmd/status || true

if [[ "${1:-}" != "--apply" ]]; then
    echo
    echo "Nothing was changed. Run with --apply to merge."
    exit 0
fi

if [[ -n "$(git status --porcelain --untracked-files=no)" ]]; then
    echo "Tracked files have local changes; commit them first. Nothing was merged." >&2
    exit 1
fi

git merge --no-edit upstream/main
make build
(cd gui && MOLELAB_FORCE_DRY_RUN=1 go test .)
echo
echo "Merged and verified. Rebuild the app with: cd gui && wails build"
echo "Publish to your fork when ready with: git push origin $branch"
