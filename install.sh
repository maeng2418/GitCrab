#!/bin/sh
# Installs the latest GitCrab release, or replaces an existing copy with it.
#
#   curl -fsSL https://raw.githubusercontent.com/maeng2418/GitCrab/main/install.sh | sh
#
# Set GITCRAB_INSTALL_DIR to install somewhere other than /Applications.
#
# The app is not notarized. Browsers mark downloads with com.apple.quarantine, which makes
# macOS block it on first launch; curl does not, so no `xattr -cr` is needed here.
set -eu

URL="https://github.com/maeng2418/GitCrab/releases/latest/download/GitCrab_universal.app.tar.gz"
BUNDLE_ID="dev.gitcrab.app"

fail() {
  echo "error: $*" >&2
  exit 1
}

cleanup() {
  # Interrupted or failed between the two moves: put the previous app back.
  if [ -d "$staging/previous.app" ] && [ ! -e "$app" ]; then
    mv "$staging/previous.app" "$app" || {
      echo "error: could not restore the previous app; it is in $staging/previous.app" >&2
      return
    }
  fi
  rm -rf "$staging"
}

# Everything runs from main, called on the last line, so a partly downloaded script does nothing.
main() {
  [ "$(uname -s)" = "Darwin" ] || fail "GitCrab runs on macOS only."

  dir="${GITCRAB_INSTALL_DIR:-/Applications}"
  mkdir -p "$dir" 2>/dev/null || fail "cannot create $dir."
  dir="$(cd "$dir" && pwd)"
  [ -w "$dir" ] || fail "no write access to $dir. Set GITCRAB_INSTALL_DIR=\"\$HOME/Applications\" to install for this user only."
  app="$dir/GitCrab.app"

  if pgrep -f "^$app/Contents/MacOS/" >/dev/null; then
    fail "GitCrab is running. Quit it and run this again."
  fi

  # Staged next to the target so the final move is a rename on the same volume.
  staging="$(mktemp -d "$dir/.gitcrab-install.XXXXXX")"
  trap cleanup EXIT
  trap 'exit 130' INT
  trap 'exit 143' TERM HUP

  echo "Downloading GitCrab..."
  curl -fL --proto '=https' --progress-bar "$URL" -o "$staging/app.tar.gz" || fail "download failed."
  tar -xzf "$staging/app.tar.gz" -C "$staging" || fail "could not extract the download."

  # The signature is ad hoc: this catches a damaged bundle, it does not prove who built it.
  new="$staging/GitCrab.app"
  codesign --verify --deep --strict "$new" || fail "the downloaded app is damaged."
  id="$(defaults read "$new/Contents/Info" CFBundleIdentifier)"
  [ "$id" = "$BUNDLE_ID" ] || fail "unexpected app in the download: $id"
  version="$(defaults read "$new/Contents/Info" CFBundleShortVersionString)"

  if [ -e "$app" ]; then
    mv "$app" "$staging/previous.app" || fail "could not replace $app."
  fi
  mv "$new" "$app" || fail "could not install to $app."

  echo "Installed GitCrab $version to $app"
  command -v git >/dev/null || echo "GitCrab needs git, which was not found."
}

main "$@"
