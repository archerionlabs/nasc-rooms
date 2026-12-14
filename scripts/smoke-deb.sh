#!/bin/sh
# Checks a package from scripts/build-deb.sh on a computer of its own architecture: its fields and files, lintian where
# present, then installs it with dpkg, runs the program and its desktop file's command, removes it, and checks nothing
# is left. It installs system wide with sudo, so it is for a CI runner, never a computer someone uses:
#   sh scripts/smoke-deb.sh <package.deb>
# Needs node, desktop-file-utils and xdg-utils. No browser opens and nothing is joined: the only links it hands the
# program are refused, or stop where no browser can be shown.
set -eu
fail() {
  echo "$1" >&2
  exit 1
}
deb=$1
root=$(cd "$(dirname "$0")/.." && pwd)
version=$(cd "$root" && node -p "require('./package.json').version")
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
mkdir -m 700 "$work/home" "$work/rooms"

dpkg-deb --info "$deb"
dpkg-deb --contents "$deb"
field() { dpkg-deb --field "$deb" "$1"; }
[ "$(field Package)" = nasc-rooms ] || fail "Package is $(field Package)"
[ "$(field Version)" = "$(echo "$version" | tr - '~')" ] || fail "Version is $(field Version), not package.json's $version"
[ "$(field Architecture)" = "$(dpkg --print-architecture)" ] || fail "Architecture is $(field Architecture), not this computer's"
[ "$(field Maintainer)" = 'Archerion Labs <hello@archerionlabs.com>' ] || fail "Maintainer is $(field Maintainer)"
case "$(field Depends)" in *'libc6 (>='*) ;; *) fail "Depends is $(field Depends)" ;; esac
# Exactly these files, and no install or removal script.
dpkg-deb --fsys-tarfile "$deb" | tar -t | sort > "$work/files"
printf '%s\n' ./ ./usr/ ./usr/bin/ ./usr/bin/nasc-rooms ./usr/share/ ./usr/share/applications/ ./usr/share/applications/nasc-rooms.desktop \
  ./usr/share/doc/ ./usr/share/doc/nasc-rooms/ ./usr/share/doc/nasc-rooms/copyright | sort | diff - "$work/files"
dpkg-deb --ctrl-tarfile "$deb" | tar -t | sort > "$work/control"
printf '%s\n' ./ ./control ./md5sums | diff - "$work/control"
if command -v lintian > /dev/null; then
  echo "lintian, shown and not failed on:"
  lintian --display-info --no-tag-display-limit "$deb" || :
else
  echo "lintian is not on this computer."
fi

sudo dpkg -i "$deb"
[ "$(command -v nasc-rooms)" = /usr/bin/nasc-rooms ] || fail "nasc-rooms on PATH is $(command -v nasc-rooms)"
[ "$(nasc-rooms --version)" = "$version" ] || fail "nasc-rooms --version said $(nasc-rooms --version)"
desktop=/usr/share/applications/nasc-rooms.desktop
desktop-file-validate "$desktop"
grep -H nasc-rooms /usr/share/applications/mimeinfo.cache || fail "mimeinfo.cache does not name nasc-rooms: update-desktop-database did not run."
# As a new account sees it: a home of its own, with no mimeapps.list.
query() { env -u XDG_CONFIG_HOME -u XDG_DATA_HOME HOME="$work/home" xdg-mime query default x-scheme-handler/nasc-rooms; }
[ "$(query)" = nasc-rooms.desktop ] || fail "xdg-mime names $(query) for nasc-rooms:// links"

# The desktop file's command for a link, as a launcher runs it: each word one argument, and %u the whole link, which no
# shell reads. NASC_ROOMS_TABS=off and no DISPLAY: no browser is shown.
command=$(sed -n 's/^Exec=//p' "$desktop")
[ "$command" = '/usr/bin/nasc-rooms open --hidden %u' ] && grep -qx Terminal=false "$desktop" || fail "The desktop file does not start open hidden with no terminal: $(cat "$desktop")"
launch() {
  link=$1
  set -f
  set -- $command
  set +f
  for word; do
    shift
    if [ "$word" = %u ]; then set -- "$@" "$link"; else set -- "$@" "$word"; fi
  done
  env -u DISPLAY -u WAYLAND_DISPLAY NASC_ROOMS_TABS=off NASC_ROOMS_HOME="$work/rooms" timeout 30 "$@" 2>&1
}
hostile='nasc-rooms://join/ABCDEF123456/../$(touch${IFS}/tmp/nasc-rooms-hostile);x'
if said=$(launch "$hostile"); then fail "open took the hostile link: $said"; fi
case "$said" in *'NASC Rooms: this is not a room link NASC Rooms can open, so nothing was joined.'*) ;; *) fail "open said: $said" ;; esac
case "$said" in *touch* | *hostile*) fail "open repeated the link: $said" ;; esac
[ ! -e /tmp/nasc-rooms-hostile ] || fail "Something ran the hostile link's command."
echo "The hostile link reached open, which refused it with the fixed line: $said"
# With no terminal, as a launcher starts it, open must go on to the step that shows its page, where no browser can be
# shown here: refusing for want of a terminal would leave a click with nothing a person can see.
said=$(launch nasc-rooms://join/ABCDEF123456) || :
case "$said" in *'not a room link'*) fail "A room link reached open broken: $said" ;; esac
case "$said" in *'NASC Rooms: no browser can be shown here, so nothing was joined.'*) ;; *) fail "open stopped before the step that shows its page: $said" ;; esac
echo "A room link reached open whole, with no terminal, which said: $said"
# A room page's tool button: the room code and one tool name, which open takes and goes on as for the plain link.
said=$(launch nasc-rooms://join/ABCDEF123456/claude) || :
case "$said" in *'not a room link'*) fail "A tool link reached open broken: $said" ;; esac
case "$said" in *'NASC Rooms: no browser can be shown here, so nothing was joined.'*) ;; *) fail "open stopped a tool link before the step that shows its page: $said" ;; esac
echo "A tool link reached open whole, which said: $said"

sudo dpkg -r nasc-rooms
! dpkg -s nasc-rooms > /dev/null 2>&1 || fail "dpkg still knows nasc-rooms: $(dpkg -s nasc-rooms)"
for path in /usr/bin/nasc-rooms "$desktop" /usr/share/doc/nasc-rooms /var/lib/dpkg/info/nasc-rooms.list /var/lib/dpkg/info/nasc-rooms.md5sums; do
  [ ! -e "$path" ] || fail "$path is still there after removal."
done
! grep -qs nasc-rooms /usr/share/applications/mimeinfo.cache || fail "mimeinfo.cache still names nasc-rooms."
[ -z "$(query)" ] || fail "xdg-mime still names $(query) for nasc-rooms:// links."
echo "Installed, checked and removed $deb: nothing of it is left."
