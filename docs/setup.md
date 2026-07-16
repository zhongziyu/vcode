# Setup

## Fedora

vcode uses Tauri 2. On Linux, Tauri needs native WebView and GTK development
packages so Rust crates such as `glib-sys`, `gio-sys`, `gdk-sys`, `gtk-sys`,
`cairo-sys-rs`, and `javascriptcore-rs-sys` can find their `pkg-config` files.

On Fedora, install the Tauri 2 prerequisites:

```sh
sudo dnf check-update
sudo dnf install webkit2gtk4.1-devel \
  openssl-devel \
  curl \
  wget \
  file \
  libappindicator-gtk3-devel \
  librsvg2-devel \
  libxdo-devel
sudo dnf group install "c-development"
```

The `cargo check --manifest-path src-tauri/Cargo.toml` failure that mentions
missing `gio-2.0.pc`, `glib-2.0.pc`, `gdk-3.0.pc`, `cairo.pc`, or
`javascriptcoregtk-4.1.pc` means these system packages are not installed or
`PKG_CONFIG_PATH` does not include them.

Reference: Tauri 2 prerequisites for Linux:
https://v2.tauri.app/start/prerequisites/

## Project Commands

Install JavaScript dependencies:

```sh
npm install
```

Build the frontend:

```sh
npm run build
```

Check the Tauri backend:

```sh
cargo check --manifest-path src-tauri/Cargo.toml
```

Run the desktop app:

```sh
npm run tauri dev
```

The npm scripts clear proxy environment variables for development, set
`NO_PROXY=127.0.0.1,localhost`, and run with `GIO_USE_PROXY_RESOLVER=gnome`
plus `GSETTINGS_BACKEND=memory`.

On Fedora KDE, WebKitGTK/GIO may otherwise choose the `libproxy` resolver and
read KDE/system proxy settings even when the shell has no proxy environment
variables. `GIO_USE_PROXY_RESOLVER=gnome` forces GIO onto the GNOME proxy
resolver, and `GSETTINGS_BACKEND=memory` gives that resolver an in-memory
settings backend whose default proxy mode is `none`. This keeps the Tauri
WebView from trying to load the local Vite server through an offline proxy such
as `127.0.0.1:9098`.

The Rust app also disables WebKitGTK proxy use for the app WebView itself on
Linux. The default Tauri window is marked with `create: false` and is created
manually after the WebKitGTK data manager is set to `NetworkProxyMode::NoProxy`.
In dev mode the app then navigates explicitly to `devUrl`, so Fedora KDE system
proxy settings do not block the local Vite server.
