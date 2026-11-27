# Snap packaging

Gitvora ships as a **strictly confined** snap built on **core26** with the
`gnome` extension. The extension supplies GTK, WebKitGTK 4.1 and desktop
integration through the `gnome-core26` content snap, so the snap itself only
contains the Gitvora binary, Git, Git LFS and the OpenSSH client.

`core26` was evaluated first and is supported by the `gnome` extension in
Snapcraft 9.2. If a future dependency needs it, switching to `core24` only
requires changing `base:` (the gnome-46-2404 runtime also provides WebKitGTK
4.1).

## Files

| Path | Purpose |
|---|---|
| `snap/snapcraft.yaml` | Snap definition |
| `snap/gui/gitvora.desktop` | Desktop launcher |
| `snap/gui/gitvora.png`, `gitvora.svg` | Store / launcher icons |

## Building locally

Snapcraft builds inside an LXD container (recommended) or directly on the
host in destructive mode. Both need administrator rights once.

```bash
# One-time setup
sudo snap install lxd
sudo lxd init --auto
sudo usermod -aG lxd "$USER"   # then log out and back in

# Build
snapcraft pack
```

On an Ubuntu 26.04 host you can skip LXD:

```bash
sudo snapcraft pack --destructive-mode
```

The result is `gitvora_<version>_<arch>.snap`.

## Installing and testing the local build

```bash
sudo snap install --dangerous ./gitvora_0.1.0_amd64.snap
sudo snap connect gitvora:password-manager-service
sudo snap connect gitvora:removable-media
sudo snap connect gitvora:ssh-keys
sudo snap connect gitvora:git-config
gitvora
```

Checks:

1. The window opens and follows the system theme.
2. **Add local repository** with the file chooser (portal) works for a
   repository in your home folder.
3. Clone over HTTPS and SSH.
4. Stage, commit, branch, fetch, pull and push.
5. Sign in to GitHub and reopen Gitvora: you stay signed in (keyring).
6. Look for denials while testing:

   ```bash
   sudo journalctl -f | grep -E "apparmor=\"DENIED\"|seccomp"
   snappy-debug   # from: sudo snap install snappy-debug
   ```

7. Run the store review tools:

   ```bash
   sudo snap install review-tools
   review-tools.snap-review gitvora_0.1.0_amd64.snap
   ```

## Confinement and interfaces

| Plug | Auto-connected | Why |
|---|---|---|
| `desktop`, `desktop-legacy`, `wayland`, `x11`, `opengl`, `gpu` | yes (extension) | Window, portals, rendering |
| `home` | yes | Repositories in your home folder (non-hidden paths) |
| `network` | yes | Fetch, push, clone, GitHub API |
| `removable-media` | no | Repositories under `/media`, `/mnt`, `/run/media` |
| `password-manager-service` | no | Store sign-in tokens in the Secret Service |
| `ssh-keys` | no (store approval) | Read `~/.ssh` keys and use them for git@ remotes |
| `gpg-keys` | no (store approval) | Sign commits when `commit.gpgsign` is enabled |
| `git-config` (personal-files) | no (store approval) | Read `~/.gitconfig`, `~/.config/git`; update `~/.gitconfig` from Settings |

`ssh-keys`, `gpg-keys` and `personal-files` are privileged interfaces. Request
auto-connection for them on the Snapcraft forum when publishing (category
*store-requests*), explaining that Gitvora is a Git client that must use the
user's existing Git and SSH configuration.

### How confinement affects behaviour

- **Git configuration** — inside the sandbox `$HOME` is
  `~/snap/gitvora/<rev>`. Gitvora runs git with `HOME=$SNAP_REAL_HOME` so the
  real `~/.gitconfig` is used (requires `git-config`).
- **Hidden folders** — the `home` interface does not allow dot-folders.
  Repositories inside hidden folders (for example `~/.config/...`) cannot be
  opened in the snap.
- **Credential helpers** — helpers installed on the host (for example
  `git-credential-libsecret` or `gh auth git-credential`) are not available
  inside the snap. Sign in to GitHub in Gitvora, or use SSH.
- **External editors and merge tools** — host applications can't be executed
  from a strict snap. "System default application" (portal) works; the
  editor picker only lists programs available inside the snap.
- **Git hooks** run inside the sandbox with the bundled tools. Hooks that call
  host-only programs (node, python, linters installed on the host) will fail.
  Those projects should use the deb / AppImage build.
- **Discarded files** are moved to a trash folder inside the snap's data
  directory (`~/snap/gitvora/current/.local/share/Trash`).

These are inherent to strict confinement. Classic confinement is **not** used.

## Versioning and channels

- Version comes from `package.json` (`adopt-info` in `snapcraft.yaml`).
  Follow SemVer: bump `package.json`, add a `CHANGELOG.md` entry, tag `vX.Y.Z`.
- Pushes to `main` → **edge**.
- Tags `v*` → **candidate**.
- Promotion to **beta** / **stable** → run the *Snap* workflow manually with
  `release-to`, or `snapcraft release gitvora <revision> stable`.

## Publishing (owner steps)

Nothing is uploaded until the owner sets this up:

```bash
snapcraft login
snapcraft register gitvora
snapcraft export-login --snaps=gitvora \
  --acls package_access,package_push,package_update,package_release -
```

Store the exported credentials as the GitHub secret
`SNAPCRAFT_STORE_CREDENTIALS` in a `snap-store` environment (add required
reviewers to gate releases). Then complete the store listing at
<https://snapcraft.io/gitvora/listing>: summary and description come from
`snapcraft.yaml`; upload screenshots from `docs/screenshots/`, the icon
`snap/gui/gitvora.png`, set the category to *Development*, and link the
source code and issue tracker.

### GitHub OAuth client id

Browser sign-in needs the public client id of a GitHub OAuth App with
**Device Flow** enabled (Settings › Developer settings › OAuth Apps). It is
not a secret. To bake it into the snap, add to the `gitvora` part:

```yaml
    build-environment:
      - GITVORA_GITHUB_CLIENT_ID: "Iv1.your-client-id"
```

Users can always sign in with a personal access token instead.
