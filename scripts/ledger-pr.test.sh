#!/usr/bin/env bash
# Exercise real local Git branches, without contacting GitHub or the price feed.
set -euo pipefail
script="$(pwd)/scripts/ledger-pr.sh"
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
export GIT_CONFIG_NOSYSTEM=1 HOME="$tmp" GH_REPO=example/fixture
export GIT_AUTHOR_NAME=test GIT_AUTHOR_EMAIL=test@example.invalid
export GIT_COMMITTER_NAME=test GIT_COMMITTER_EMAIL=test@example.invalid
export PATH="$tmp:$PATH"
cat > "$tmp/gh" <<'FAKE'
#!/usr/bin/env bash
set -eu
[[ "$1" == pr && "$*" == *"--base master"* && "$*" == *"--head automation/daily-ledger"* ]]
case "$2" in
  list) if [[ -e "$HOME/open" ]]; then echo 1; fi ;;
  create)
    [[ ! -e "$HOME/open" ]]
    if [[ -e "$HOME/fail" ]]; then exit 42; fi
    touch "$HOME/open"
    echo opened >> "$HOME/events" ;;
  *) exit 2 ;;
esac
FAKE
chmod +x "$tmp/gh"
git init -q --bare -b master "$tmp/origin"
git init -q -b master "$tmp/work"
cd "$tmp/work"
git remote add origin "$tmp/origin"
mkdir ledger
echo base > ledger/summary.json
git add ledger
git commit -qm base
git push -q origin master
initial=$(git rev-parse HEAD)
branch=automation/daily-ledger
start() {
  local runner
  runner=$(mktemp -d "$tmp/runner.XXXXXX")
  git clone -q "$tmp/origin" "$runner"
  cd "$runner"
  git checkout -q --detach origin/master
  bash "$script" prepare
}
publish() { bash "$script" publish; }
start
publish
[[ ! -e "$tmp/open" ]]
echo one > ledger/summary.json
touch "$tmp/fail"
if publish; then exit 1; else [[ $? == 42 ]]; fi
first=$(git rev-parse "origin/$branch")
[[ $(git rev-parse origin/master) == "$initial" ]]
mv "$tmp/fail" "$tmp/failed"
start
[[ $(cat ledger/summary.json) == one ]]
publish
[[ -e "$tmp/open" && $(git rev-parse "origin/$branch") == "$first" ]]
start
echo two > ledger/summary.json
publish
second=$(git rev-parse "origin/$branch")
git merge-base --is-ancestor "$first" "$second"
[[ "$first" != "$second" && $(wc -l < "$tmp/events") == 1 ]]
[[ $(git rev-parse origin/master) == "$initial" ]]
git checkout -q master
git merge -q --squash "$second"
git commit -qm accepted
git push -q origin master
mv "$tmp/open" "$tmp/closed"
start
publish
[[ ! -e "$tmp/open" ]]
start
echo three > ledger/summary.json
publish
[[ $(wc -l < "$tmp/events") == 2 ]]
git checkout -q --detach "origin/$branch"
echo unrelated > other
git add other
git commit -qm unrelated
git push -q origin "HEAD:refs/heads/$branch"
if start; then echo "Accepted unrelated files" >&2; exit 1; fi
echo "Ledger PR tests passed"
