# Preparing a multi-platform release

Use the public `PSerban93/Achievements` repository for release builds. The private
Linux repository remains for manual test builds. This process prepares a draft;
it never publishes a release or changes an already published release.

## Before creating the tag

1. Review and commit the production changes, workflows, build scripts and native
   sources. Keep local tests, logs, credentials, `node_modules`, `dist` and build
   caches out of Git.
2. Include `tools/schema_parse_linux.tar.gz` together with its provenance JSON.
   Windows uses the existing `tools/schema_parse.zip`. macOS builds its own
   native runtime when a matching, verified archive is not already available.
3. Use Node.js 24 and run `npm ci --include=dev --include=optional`.
4. Run `node build/release-preflight.js`. It checks version/lock consistency and
   the required source and Linux runtime inputs. Running it locally does not
   prove that uncommitted inputs will exist in a clean checkout: review the
   selected Git changes before committing.
5. `package.json`, the lockfile and the tag must agree. For version `1.3.4`,
   the release tag is `v1.3.4`. Build every platform from that same commit.

## Build and prepare a draft

Push the reviewed sources to the public repository, then create and push the tag:

```sh
git tag v1.3.4
git push origin v1.3.4
```

**Actions → Prepare release** runs Linux x64 and macOS x64/arm64 builds. Linux
also creates the separate Decky installation ZIP. Each build verifies its package
format, native resources, architecture and update metadata and records hashes
and the exact source commit. The publishing job waits for all three builds,
checks those manifests again and creates/updates a draft release.

Windows remains a local build using the existing signing commands, for example
`npm run dist:self-signed`. Attach its installer, `latest.yml` and generated
blockmap to the draft manually. CI does not replace Windows files.

CI uploads `SHA256SUMS-linux-macos-decky.txt` for the assets it prepared. Windows
is built separately and is not included in that checksum file.

For a failed run, use **Re-run failed jobs**. A draft can be retried at the same
tag/commit. Published releases are rejected. Do not move an existing release tag
to another commit; use a new version/tag when the source needs changes.

## Manual builds and private repositories

- **Prepare release → Run workflow**, with an empty release tag, produces Actions
  artifacts only. Enter an existing `v<version>` tag to prepare a draft in the
  public repository.
- **Linux packages** and **macOS packages** remain available as individual manual
  workflows. They do not upload to a release.
- Tag pushes in private repositories do not start the combined release builds.
  Manual private builds still consume the applicable Actions allowance.
- Artifacts are retained for seven days; release assets are separate downloads.
- A release published manually does not start another compilation.

## macOS signing and updates

The default is an **ad-hoc signed experimental build**, without Apple notarization.
It uses manual updates; packaging writes `appUpdatesEnabled: false` into that Mac
application only. Windows and Linux update behavior is unchanged. Gatekeeper can
still require explicit approval for an application downloaded outside the App
Store; ad-hoc signing is not Developer ID signing.

For Developer ID signing and notarization in Actions, set repository variable
`MACOS_SIGNING_ENABLED` to `true` and configure these repository secrets:

- `CSC_LINK`: the base64-encoded Developer ID Application certificate/P12.
- `CSC_KEY_PASSWORD`: its password.
- `APPLE_ID`, `APPLE_APP_SPECIFIC_PASSWORD`, `APPLE_TEAM_ID`: notarization credentials.

Both architectures use the same policy. If enabled credentials are missing or
signing/notarization fails, the build fails instead of silently publishing an
unsigned replacement. Package verification checks the code signature and the
notarization ticket on macOS. Verified update metadata for both architectures is
combined into the same channel file, such as `latest-mac.yml`.

For local builds, `ACHIEVEMENTS_MACOS_SIGNING=developer-id` enables this policy;
the signing helper also accepts the documented Apple API-key or keychain
notarization credentials. `ACHIEVEMENTS_MACOS_SIGNING=adhoc` selects manual-update
experimental builds explicitly.

## Before publishing

Download the actual release packages and test the installed applications. Check
Linux on Mint/Bazzite, both available Mac architectures, and the Decky ZIP through
Decky's installer. Include notifications, Primary/explicit monitor screenshots,
recording, overlay/controller input, game launching and playtime in the test.

From the exact tag checkout, after attaching the Windows assets, run:

```sh
node build/check-release-ready.js v1.3.4
```

This command uses authenticated `gh` read requests to check required asset names
and attached Windows/Linux/macOS updater references. Unsigned Mac builds do not
include updater metadata. The check does not publish or replace files, and
does not replace the Windows signing checks or installed-app tests. Add the final
changelog and publish the draft manually only when testing is complete. For a
stable release, leave **Set as a pre-release** unchecked.
