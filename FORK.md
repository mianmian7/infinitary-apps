# This fork

`mianmian7/infinitary-apps` is upstream `infinitary-labs/infinitary-apps` plus a small stack of self-contained commits so the branch rebases onto a new `upstream/main` with `git rebase upstream/main`.
Nothing in the fork names a private address, key or account: every personal endpoint is set at run time in the app's own Settings.

```sh
git remote add upstream https://github.com/infinitary-labs/infinitary-apps.git
git remote set-url --push upstream DISABLED
git fetch upstream && git rebase upstream/main
```

## What it changes

1. **A hub's allowance on a custom connection** (`docs/custom-api.md`, "An allowance address"; `docs/quota.md`, "A gateway's account list").
   A custom connection's Allowance reader may hold its gateway's quota address under the connection's own address, such as `https://<gateway>/v1/magpie/quotas` on `https://<gateway>/v1`, asked with the connection's own key every five minutes.
   Each provider's windows scope to the model family its accounts serve (`Codex · 7 days`, `Devin · 7 days`, `Grok · 7 days`, `Claude · 7 days`, `Gemini · 7 days`); when two scopes match a model id, the one earliest in its id wins (`devin/claude-opus-5-5` reads Devin's pool), and each connection keeps only the pools that bound its own models.
2. **Linux arm64** (`docs/linux-packages.md`, "arm64"): the look, the join command and the published names read an arm64 Linux computer.
3. **Fork builds**: `.github/workflows/fork-release.yml` builds the Mac universal zip and the Linux x64 and arm64 AppImage and Ubuntu package on GitHub's machines, on request or on a `v*-fork*` tag such as `v0.8.16-fork.1` (which publishes a prerelease with every file's SHA-256). `scripts/fork/build-config.mjs` derives the arm64 and unsigned Mac configs from upstream's.
4. **Fork runtime guards**:
   - a `-fork` version never reads upstream's update feeds or installs over itself;
   - on `-fork` builds, remote work computers running on their Terminal Claude login do not raise the recurring "move to own folder" card.
5. **Upstream fixes kept here until upstream has them**:
   - a subscription signed in only on another computer, such as Claude Pro on a Linux worker, is listed on the home board, so its slots seed and it routes;
   - a custom model with a reasoning profile or stated reasoning no longer shows `Reasons on its own`;
   - Antigravity finds a sign-in `agy` keeps as a file (`~/.gemini/antigravity-cli/antigravity-oauth-token` on a headless Linux computer) from the app's own `--gemini-dir` folders, by a symlink to that file, never a read or a copy.

## Setting a Magpie connection's allowance

In Settings, Intelligence, edit the custom connection, put its quota address in Allowance reader (the connection's address followed by `/magpie/quotas`) and save.
The gateway key the connection holds must be allowed to read quotas (`magpie gateway-key access <id> full` or `read-only`, and `magpie gateway-key quotas <id> on` for a key held to some models or accounts).

## Building locally

Always pass a `-fork` version (`X.Y.Z-fork.N`) so the packaged app keeps the fork update guard active:

```sh
VERSION=0.8.16-fork.1
pnpm install --frozen-lockfile && INFINITARY_RELEASE_VERSION="$VERSION" pnpm build
# Linux x64
pnpm exec electron-builder --linux AppImage deb --x64 --config electron-builder.linux.yml \
  --publish never -c.extraMetadata.version="$VERSION"
# Linux arm64, on an arm64 machine whose own cc compiles the load supervisor
node scripts/fork/build-config.mjs linux-arm64 && pnpm exec electron-builder --linux --arm64 \
  --config packaging/generated/electron-builder.linux-arm64.json \
  --publish never -c.extraMetadata.version="$VERSION"
```

## Mac

The workflow's Mac zip carries an ad-hoc signature only.
On a Mac, build a single-arch `.app` without touching upstream's `electron-builder.yml` or `pnpm package:mac`, then sign it with this Mac's existing `Infinitary Local Dev` certificate:

```sh
VERSION=0.8.16-fork.1
pnpm install --frozen-lockfile && INFINITARY_RELEASE_VERSION="$VERSION" pnpm build
node scripts/fork/build-config.mjs mac --version="$VERSION" --arch=arm64
CSC_IDENTITY_AUTO_DISCOVERY=false pnpm exec electron-builder --mac --arm64 \
  --config packaging/generated/electron-builder.mac-fork.json --publish never
node scripts/fork/sign-mac-fork.mjs dist/mac-arm64/Infinitary.app
```

`sign-mac-fork.mjs` signs `Infinitary Background` and `Infinitary.app` under `com.getinfinitary.infinitary`, verifies `--deep --strict` and the designated requirement, and checks the local signing keychain left the user search list.
It refuses when `~/.infinitary/local-codesign` is missing rather than making new material.
Keep the installed `/Applications/Infinitary.app` backed up until the new copy is checked.
