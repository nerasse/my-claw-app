#!/usr/bin/env bash
set -euo pipefail

# Bump the release version in one commit: the versionName literal and the versionCode literal
# in android/app/build.gradle, and the version in package.json. The versionCode literal must
# equal the commit count of the bump commit itself: CI injects the same number at build, the
# literal is what a build outside CI (F-Droid's build server) falls back to and what its update
# check reads. The release workflow refuses a tag whose literal disagrees.
# Usage: scripts/bump-version.sh <version>
#   scripts/bump-version.sh 0.6.258
# Then: git push origin main; git tag v<version>; git push origin v<version>   (tag the bump commit)

if [[ "$#" -ne 1 ]]; then
  echo "usage: $0 <version>" >&2
  exit 1
fi
VERSION="$1"
[[ "$VERSION" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]] || { echo "not a release version: ${VERSION}" >&2; exit 1; }

cd "$(dirname "$0")/.."
[[ -z "$(git status --porcelain)" ]] || { echo "worktree not clean, commit or stash first" >&2; exit 1; }

# The bump commit does not exist yet: its count is one more than HEAD's.
CODE=$(( $(git rev-list --count HEAD) + 1 ))

GRADLE=android/app/build.gradle
sed -i -E "s/versionCode (project\.findProperty\('versionCode'\)\?\.toInteger\(\) \?:) [0-9]+/versionCode \1 ${CODE}/" "$GRADLE"
sed -i -E "s/versionName (project\.findProperty\('versionName'\) \?:) \"[^\"]+\"/versionName \1 \"${VERSION}\"/" "$GRADLE"
grep -q "versionCode .*?: ${CODE}\$" "$GRADLE" || { echo "versionCode literal not written in ${GRADLE}" >&2; exit 1; }
grep -q "versionName .*\"${VERSION}\"\$" "$GRADLE" || { echo "versionName literal not written in ${GRADLE}" >&2; exit 1; }

jq --arg v "$VERSION" '.version=$v' package.json > package.json.tmp && mv package.json.tmp package.json
[[ "$(jq -r .version package.json)" == "$VERSION" ]] || { echo "package.json version not written" >&2; exit 1; }

git add "$GRADLE" package.json
git commit -q -m "chore: bump ${VERSION}"
echo "bumped ${VERSION}: versionCode ${CODE} = commit count $(git rev-list --count HEAD) of $(git rev-parse --short HEAD)"
