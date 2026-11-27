# Installing Gitvora

## Snap Store (recommended)

Once published, install the strictly confined snap:

```bash
sudo snap install gitvora
```

Gitvora does **not** require `--classic`.

### Optional interfaces

Some features need interfaces that snapd does not connect automatically.
Connect the ones you need once:

```bash
# Repositories outside your home folder (/media, /mnt, …)
sudo snap connect gitvora:removable-media

# Sign-in tokens in your desktop keyring (GNOME Keyring, KWallet, …)
sudo snap connect gitvora:password-manager-service

# SSH keys and agent for git@… remotes
sudo snap connect gitvora:ssh-keys

# GPG signing keys (commit.gpgsign)
sudo snap connect gitvora:gpg-keys

# Read / update ~/.gitconfig
sudo snap connect gitvora:git-config
```

Check what is connected with `snap connections gitvora`.

## Installing a locally built snap

```bash
sudo snap install --dangerous ./gitvora_0.1.0_amd64.snap
```

Locally installed snaps have no store assertions, so connect the interfaces
above manually.

## Debian / Ubuntu package

Download the `.deb` from the GitHub releases page and run:

```bash
sudo apt install ./Gitvora_0.1.0_amd64.deb
```

It depends on `git` and the WebKitGTK 4.1 runtime (`libwebkit2gtk-4.1-0`).

## Fedora / RPM

```bash
sudo dnf install ./Gitvora-0.1.0-1.x86_64.rpm
```

## AppImage

```bash
chmod +x Gitvora_0.1.0_amd64.AppImage
./Gitvora_0.1.0_amd64.AppImage
```

The AppImage uses the system `git`.

## Requirements

- Linux with X11 or Wayland (GNOME, KDE Plasma, Cinnamon, Xfce, …).
- Git 2.31 or newer for the deb / rpm / AppImage builds (the snap bundles Git).
- A Secret Service provider (GNOME Keyring, KWallet, KeePassXC) to stay
  signed in to GitHub.

## Uninstalling

```bash
sudo snap remove gitvora      # snap
sudo apt remove gitvora       # deb
```

Settings live in `~/.config/io.github.ammarqaisar11a55.gitvora`
(`~/snap/gitvora/` for the snap). Removing them does not touch any repository.
