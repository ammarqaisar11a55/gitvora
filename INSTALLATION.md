# Installing Gitvora

Packages are published on the
[GitHub releases](https://github.com/ammarqaisar11a55/gitvora/releases) page for
x86_64 (amd64) and aarch64 (arm64). Each release includes a `SHA256SUMS` file:

```bash
sha256sum --check --ignore-missing SHA256SUMS
```

## Debian / Ubuntu / Linux Mint / Pop!_OS / Zorin OS (.deb)

```bash
sudo apt install ./gitvora_0.1.0_amd64.deb
```

apt installs the dependencies (`git`, WebKitGTK 4.1). Requires Ubuntu 22.04,
Debian 12 or newer.

## Fedora / RHEL / openSUSE (.rpm)

```bash
sudo dnf install ./gitvora-0.1.0-1.x86_64.rpm       # Fedora, RHEL, Alma, Rocky
sudo zypper install ./gitvora-0.1.0-1.x86_64.rpm    # openSUSE
```

## AppImage (any distribution)

```bash
chmod +x Gitvora-0.1.0-x86_64.AppImage
./Gitvora-0.1.0-x86_64.AppImage
```

The AppImage uses the system `git`.

## Portable archive (Arch Linux and others)

```bash
tar -xzf gitvora-0.1.0-linux-x86_64.tar.gz
cd gitvora-0.1.0-linux-x86_64
./gitvora
```

It needs `git` and WebKitGTK 4.1 from your distribution, for example
`sudo pacman -S git webkit2gtk-4.1` on Arch. To add it to your application
menu, copy `share/` into `~/.local/share/` and `gitvora` into `~/.local/bin/`.

## Snap Store (coming later)

The snap is prepared but not published yet. Once it is, install it with:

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

## Requirements

- Linux with X11 or Wayland (GNOME, KDE Plasma, Cinnamon, Xfce, …).
- Git 2.31 or newer for the deb / rpm / AppImage builds (the snap bundles Git).
- A Secret Service provider (GNOME Keyring, KWallet, KeePassXC) to stay
  signed in to GitHub.

## Uninstalling

```bash
sudo apt remove gitvora       # deb
sudo dnf remove gitvora       # rpm
sudo snap remove gitvora      # snap
```

Settings live in `~/.config/io.github.ammarqaisar11a55.gitvora`
(`~/snap/gitvora/` for the snap). Removing them does not touch any repository.
