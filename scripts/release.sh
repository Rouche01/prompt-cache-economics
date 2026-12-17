#!/usr/bin/env bash
# Bump version, push, and create a GitHub Release (triggers Publish workflow → npm).
set -euo pipefail

cd "$(dirname "$0")/.."

bump="${1:-}"
if [[ -z "$bump" || ! "$bump" =~ ^(patch|minor|major|[0-9]+\.[0-9]+\.[0-9]+)$ ]]; then
  echo "Usage: npm run release -- <patch|minor|major|x.y.z>"
  echo "Example: npm run release -- patch"
  exit 1
fi

if ! command -v gh >/dev/null; then
  echo "gh CLI is required (https://cli.github.com/)"
  exit 1
fi

if [[ -n "$(git status --porcelain)" ]]; then
  echo "Working tree is dirty. Commit or stash changes first."
  git status -sb
  exit 1
fi

branch="$(git rev-parse --abbrev-ref HEAD)"
if [[ "$branch" != "main" ]]; then
  echo "Refuse to release from branch '$branch' (expected main)."
  exit 1
fi

git fetch origin main
if [[ "$(git rev-parse HEAD)" != "$(git rev-parse origin/main)" ]]; then
  echo "Local main is not in sync with origin/main. Pull/push first."
  exit 1
fi

if [[ ! -f .github/workflows/publish.yml ]]; then
  echo "Missing .github/workflows/publish.yml — push the publish workflow before releasing."
  exit 1
fi

npm test
npm run typecheck

# Bumps package.json, creates commit + annotated tag vX.Y.Z
npm version "$bump" -m "Release v%s"

version="$(node -p "require('./package.json').version")"
tag="v${version}"

git push origin main
git push origin "$tag"

gh release create "$tag" --title "$tag" --generate-notes

echo
echo "Release $tag created."
echo "Watch: gh run watch --workflow=Publish"
echo "npm:   https://www.npmjs.com/package/prompt-cache-economics"
