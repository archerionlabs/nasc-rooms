#!/bin/sh
# NASC Rooms installer for macOS and Linux, in POSIX sh:
#   curl -fsSL https://rooms.archerionlabs.com/install.sh | sh
# It downloads the program for this computer and SHA256SUMS.txt from the latest GitHub release, stops unless
# the two match, and installs to ~/.local/bin/nasc-rooms. No sudo. Run it again to update.
# NASC_ROOMS_TEST_BASE and NASC_ROOMS_TEST_DIR are for tests only: another download address and another folder.
# All of it is in main, run on the last line, so a download cut short runs nothing.
set -eu

fail() {
  echo "$1" >&2
  exit 1
}

# Downloads a file of the release to $1, or stops with curl's reason, without its "curl: (22) " in front.
fetch() {
  why=$(curl -fsSL --proto "$proto" --proto-redir "$proto" -o "$1" "$base/$2" 2>&1) ||
    fail "Could not download NASC Rooms for this computer from GitHub: ${why#curl: (*) }. Nothing was installed."
}

main() {
  case "$(uname -s)" in
    Darwin) os=macos ;;
    Linux) os=linux ;;
    *) fail "This installer is for macOS and Linux. On Windows, in PowerShell: irm https://rooms.archerionlabs.com/install.ps1 | iex" ;;
  esac
  case "$(uname -m)" in
    x86_64 | amd64) arch=x64 ;;
    arm64 | aarch64) arch=arm64 ;;
    *) fail "NASC Rooms runs on 64-bit x64 or Arm, and this computer is $(uname -m)." ;;
  esac
  name="nasc-rooms-$os-$arch"
  base="${NASC_ROOMS_TEST_BASE:-https://github.com/archerionlabs/nasc-rooms/releases/latest/download}"
  dir="${NASC_ROOMS_TEST_DIR:-$HOME/.local/bin}"
  part="$dir/.nasc-rooms.download"
  sums="$dir/.nasc-rooms.sums"
  # https only, redirects too. The test mode's stand-in release on 127.0.0.1 is plain http, so only there http is allowed:
  # 127.0.0.1, a port in digits, then the path or nothing, so no 127.0.0.1:1@otherhost.
  proto='=https'
  port=${base#http://127.0.0.1:}
  case "$base" in http://127.0.0.1:[0-9]*) case "${port%%/*}" in *[!0-9]*) ;; *) proto='=https,http' ;; esac ;; esac

  made=
  [ -d "$dir" ] || made=1
  mkdir -p "$dir"
  trap 'rm -f "$part" "$sums"; [ -z "$made" ] || rmdir "$dir" 2> /dev/null || :' EXIT # the folder only if this made it and it is empty
  trap 'exit 1' HUP INT TERM # so the line above runs on Ctrl+C too, which dash otherwise skips
  echo "Downloading NASC Rooms for $os on $arch from $base"
  fetch "$sums" SHA256SUMS.txt
  fetch "$part" "$name"
  want=$(awk -v f="$name" '$2 == f { print $1 }' "$sums")
  if [ "$os" = macos ]; then got=$(shasum -a 256 "$part"); else got=$(sha256sum "$part"); fi
  if [ -z "$want" ] || [ "${got%% *}" != "$want" ]; then
    fail "The download does not match the release's SHA256SUMS.txt, so nothing was installed. Try again later, and if it happens again, tell us: https://github.com/archerionlabs/nasc-rooms/issues"
  fi
  if [ -e "$dir/nasc-rooms" ]; then did=Updated; else did=Installed; fi
  chmod 755 "$part"
  mv -f "$part" "$dir/nasc-rooms"
  echo "$did NASC Rooms at $dir/nasc-rooms, checked against the release's SHA256SUMS.txt."
  if [ "$os" = macos ]; then
    echo "There is nothing to approve: macOS asks about a downloaded program only when it carries the quarantine mark a browser adds, and curl adds none."
  fi

  # On Linux, nasc-rooms:// links for this account, the freedesktop way, for the Start your AI buttons on a room page:
  # open takes only a room code from a link and asks before it joins. With no terminal and --hidden, as on Windows, it
  # shows only its page, and opens a terminal window for the join. A folder name a desktop file cannot quote plainly
  # is not registered.
  apps="${XDG_DATA_HOME:-$HOME/.local/share}/applications"
  if [ "$os" = linux ]; then
    open="\"$dir/nasc-rooms\" open --hidden %u"
    unable="nasc-rooms:// links could not be registered on this computer, so the Start your AI buttons on a room page do not open NASC Rooms here. Everything else works."
    if [ -n "${NASC_ROOMS_TEST_DIR:-}" ]; then
      echo "Test mode, so no link is registered. A nasc-rooms:// link would run: $open"
    elif ! command -v xdg-mime > /dev/null 2>&1; then
      echo "nasc-rooms:// links are not registered, since this computer has no xdg-mime, so the Start your AI buttons on a room page do not open NASC Rooms here. Everything else works."
    else
      case "$dir" in
        *[\"\`\$\\%]*) echo "$unable" ;;
        *)
          { mkdir -p "$apps" &&
            printf '[Desktop Entry]\nType=Application\nName=NASC Rooms\nExec=%s\nTerminal=false\nNoDisplay=true\nMimeType=x-scheme-handler/nasc-rooms;\n' "$open" > "$apps/nasc-rooms.desktop" &&
            xdg-mime default nasc-rooms.desktop x-scheme-handler/nasc-rooms > /dev/null 2>&1 &&
            echo "Registered nasc-rooms:// links for your account, so the Start your AI buttons on a room page open NASC Rooms."; } ||
            echo "$unable"
          ;;
      esac
    fi
  fi

  case ":$PATH:" in
    *":$dir:"*) echo "Type nasc-rooms to start." ;;
    *)
      line="export PATH=\"$dir:\$PATH\""
      case "$(basename "${SHELL:-sh}")" in
        zsh) rc="$HOME/.zshrc" ;;
        bash) if [ "$os" = macos ]; then rc="$HOME/.bash_profile"; else rc="$HOME/.bashrc"; fi ;;
        fish) rc="$HOME/.config/fish/config.fish" line="fish_add_path \"$dir\"" ;;
        *) rc="$HOME/.profile" ;;
      esac
      echo "$dir is not on your PATH. Add this line to $rc, then open a new terminal and type nasc-rooms to start:"
      echo "  $line"
      ;;
  esac
  echo "To update, run this installer again. To uninstall, run the line below. It runs undo --all first, which takes out the hooks and files its joins left, since hooks left without the program refuse every tool call in their folder."
  unlink=
  if [ "$os" = linux ]; then
    unlink=" && rm -f \"$apps/nasc-rooms.desktop\""
    # And the account's default that xdg-mime wrote, which would name a desktop file that is gone. Where the system
    # package is installed, its desktop file of the same name then opens the links.
    mimeapps="${XDG_CONFIG_HOME:-$HOME/.config}/mimeapps.list"
    if [ -f "$mimeapps" ]; then unlink="$unlink && sed -i '/^x-scheme-handler\\/nasc-rooms=nasc-rooms\\.desktop;*\$/d' \"$mimeapps\""; fi
  fi
  printf '  %s\n' "\"$dir/nasc-rooms\" undo --all && rm \"$dir/nasc-rooms\"$unlink"
  twice
}

# Says so when an npm copy is on the PATH as well. Typing nasc-rooms runs the one whose folder comes first there. npm's
# command is a link to a package it keeps in lib, beside that folder. In ( ), so what it sets ends with it.
twice() (
  set -f
  IFS=:
  npm='' first=''
  for d in $PATH; do
    d=${d%/}
    if [ "$d" = "$dir" ]; then
      first=${first:-this program}
    elif [ -z "$npm" ] && [ -L "$d/nasc-rooms" ] && [ -f "${d%/*}/lib/node_modules/nasc-rooms/package.json" ]; then
      npm=$d
      first=${first:-the npm copy}
    fi
  done
  if [ -n "$npm" ]; then
    case ":$PATH:" in *":$dir:"*) ;; *) first="the npm copy until you add the line above" ;; esac
    echo "NASC Rooms is installed twice: this program in $dir, and an npm copy in $npm. In a new terminal, nasc-rooms runs $first."
    echo "To remove the npm copy: npm uninstall -g nasc-rooms --prefix \"${npm%/*}\""
  fi
)

main "$@"
