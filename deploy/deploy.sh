#!/bin/bash
set -euo pipefail
umask 022
export PATH=/usr/local/bin:/usr/bin:/bin

if [[ ! ${SSH_ORIGINAL_COMMAND:-} =~ ^deploy\ ([0-9a-f]{40})$ ]]; then
  echo 'Expected: deploy <GitHub commit SHA>' >&2
  exit 2
fi
sha=${BASH_REMATCH[1]}
base=/opt/auto-doc
bun=/usr/local/lib/auto-doc/bun
export HOME="$base/cache"
export AUTO_DOC_V2_TEMPLATE_DIR=/etc/auto-doc/templates
exec 9>"$base/deploy.lock"
flock -w 120 9

gitRepo() { git --git-dir="$base/repo.git" "$@"; }
gitRepo fetch --no-tags origin +refs/heads/main:refs/remotes/origin/main
if [[ "$(gitRepo rev-parse origin/main)" != "$sha" ]]; then
  echo "Skipped $sha: no longer the head of main."
  exit 0
fi

health() { curl --silent --fail --output /dev/null --max-time 2 http://127.0.0.1:3100/health; }
previous=$(readlink "$base/current" || true)
if [[ -n $previous && "$(<"$previous/.deploy-sha")" == "$sha" ]] && health; then
  echo "$sha is already running and healthy."
  exit 0
fi

release=$(mktemp -d "$base/releases/$sha.XXXXXX")
switched=0
activate() {
  ln -sfn -- "$1" "$base/current.next"
  mv -Tf -- "$base/current.next" "$base/current"
}
cleanup() {
  status=$?
  trap - EXIT
  set +e
  if (( status != 0 && switched )); then
    if [[ -n $previous ]]; then
      echo "Deploy failed; restoring $(basename "$previous")." >&2
      activate "$previous" && sudo -n /usr/bin/systemctl restart auto-doc.service
    else
      sudo -n /usr/bin/systemctl stop auto-doc.service
      rm -f -- "$base/current"
    fi
  fi
  if [[ "$(readlink "$base/current" || true)" != "$release" ]]; then
    rm -rf -- "$release"
  fi
  exit "$status"
}
trap cleanup EXIT
trap 'exit 1' HUP INT TERM

gitRepo archive "$sha" | tar -xf - -C "$release"
(
  cd "$release"
  "$bun" install --frozen-lockfile
  "$bun" test
)
printf '%s\n' "$sha" > "$release/.deploy-sha"
chmod 755 "$release"
switched=1
activate "$release"
sudo -n /usr/bin/systemctl restart auto-doc.service

for ((i=0; i<60; i++)); do
  if health; then
    switched=0
    for old in "$base/releases"/*; do
      [[ "$old" == "$release" || "$old" == "$previous" ]] || rm -rf -- "$old"
    done
    echo "Deployed $sha; /health is OK."
    exit 0
  fi
  sleep 1
done
echo '/health did not become ready after restart.' >&2
exit 1
