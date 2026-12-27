#!/usr/bin/env bash
set -euo pipefail

branch=automation/daily-ledger
pending=refs/remotes/origin/$branch
base=refs/remotes/origin/master
git config user.name "github-actions[bot]"
git config user.email "41898282+github-actions[bot]@users.noreply.github.com"

case "${1:-}" in
  prepare)
    # A previous day's PR may still be open. Only import ledger data.
    test "$(git rev-parse HEAD)" = "$(git rev-parse "$base")"
    if git show-ref --verify --quiet "$pending"; then
      git diff --quiet "HEAD...$pending" -- . ':(exclude)ledger/**' || {
        echo "Unexpected changes outside ledger on $branch" >&2
        exit 1
      }
      if git ls-tree -r "$pending" -- ledger | grep -E '^(120000|160000) '; then
        echo "Unexpected link in pending ledger" >&2
        exit 1
      fi
      git merge --no-commit --no-ff "$pending"
    fi
    ;;
  publish)
    git add -- ledger
    git diff --cached --quiet HEAD -- . ':(exclude)ledger/**'
    if git diff --cached --quiet HEAD -- ledger; then
      echo "No pending ledger changes"
      exit 0
    fi

    # A failed PR creation can leave a published branch with no PR.
    # Retry that operation even when nothing new was generated.
    if git show-ref --verify --quiet "$pending" && git diff --cached --quiet "$pending" -- ledger; then
      echo "Ledger branch is current"
    else
      git commit -m "data(ledger): $(date -u +%F)"
      git push origin "HEAD:refs/heads/$branch"
    fi
    pr=$(gh pr list --repo "$GH_REPO" --base master --head "$branch" --state open --json number --jq '.[0].number // empty')
    if [[ -z "$pr" ]]; then
      gh pr create --repo "$GH_REPO" --base master --head "$branch" \
        --title "data(ledger): publish pending daily calls and results" \
        --body "Review the pending ledger entries and timestamps. Approve workflow runs if prompted. The daily job appends new entries here until this PR merges."
    else
      echo "Ledger updates are pending in PR #$pr"
    fi
    ;;
  *) echo "Expected prepare or publish" >&2; exit 2 ;;
esac
