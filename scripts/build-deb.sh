#!/bin/sh
# The Debian and Ubuntu package of NASC Rooms, made from a program scripts/build-exe.mjs built for Linux:
#   sh scripts/build-deb.sh <program> <amd64 | arm64> <package.deb>
# It installs the program as /usr/bin/nasc-rooms and a desktop file that opens nasc-rooms:// links with it. It has no
# install or removal script: desktop-file-utils' own dpkg trigger updates the system's list of link handlers each time
# a package adds or removes a desktop file, and update-desktop-database exists only where that package is installed.
# The version is package.json's, with a prerelease's dash as Debian's tilde, so 1.0.0-rc.1 comes before 1.0.0.
# Needs node, dpkg-deb and dpkg-shlibdeps. The package is not signed.
set -eu
if [ $# -ne 3 ]; then
  echo "Use: sh scripts/build-deb.sh <program> <amd64 | arm64> <package.deb>" >&2
  exit 1
fi
program=$1 arch=$2 out=$3
root=$(cd "$(dirname "$0")/.." && pwd)
version=$(cd "$root" && node -p "require('./package.json').version" | tr - '~')
umask 022
stage=$(mktemp -d)
trap 'rm -rf "$stage"' EXIT
chmod 755 "$stage"
mkdir -p "$stage/DEBIAN" "$stage/usr/bin" "$stage/usr/share/applications" "$stage/usr/share/doc/nasc-rooms"
cp "$program" "$stage/usr/bin/nasc-rooms"
chmod 755 "$stage/usr/bin/nasc-rooms"

# Terminal=false and open --hidden, as on Windows: a link starts the program with no terminal window, it shows only its
# page, and the join opens a terminal window of its own. Opened from the app menu, %u is nothing, which is open alone.
cat > "$stage/usr/share/applications/nasc-rooms.desktop" << 'EOF'
[Desktop Entry]
Type=Application
Name=NASC Rooms
Comment=One room for the AI coding tools you already use
Exec=/usr/bin/nasc-rooms open --hidden %u
Terminal=false
Categories=Development;
MimeType=x-scheme-handler/nasc-rooms;
EOF

{
  printf 'NASC Rooms, by Archerion Labs: https://github.com/archerionlabs/nasc-rooms\n\n'
  printf 'Licensed under the GNU Affero General Public License, version 3 only (AGPL-3.0-only), whose text follows.\n'
  printf 'The program includes Node.js and the npm packages named in package-lock.json, each under its own license.\n\n'
  cat "$root/LICENSE"
} > "$stage/usr/share/doc/nasc-rooms/copyright"

# The shared libraries the program needs, by Debian package and least version, found as a Debian build finds them.
# dpkg-shlibdeps reads a debian/control, which only this step needs.
mkdir "$stage/debian"
printf 'Source: nasc-rooms\n\nPackage: nasc-rooms\nArchitecture: any\n' > "$stage/debian/control"
depends=$(cd "$stage" && dpkg-shlibdeps -O usr/bin/nasc-rooms | sed -n 's/^shlibs:Depends=//p')
rm -r "$stage/debian"
if [ -z "$depends" ]; then
  echo "dpkg-shlibdeps found no shared libraries in $program, so no package was made." >&2
  exit 1
fi

(cd "$stage" && find usr -type f -exec md5sum {} + > DEBIAN/md5sums)
cat > "$stage/DEBIAN/control" << EOF
Package: nasc-rooms
Version: $version
Architecture: $arch
Maintainer: Archerion Labs <hello@archerionlabs.com>
Installed-Size: $(du -sk "$stage/usr" | cut -f1)
Depends: $depends
Section: devel
Priority: optional
Homepage: https://rooms.archerionlabs.com
Description: One room for the AI coding tools you already use
 NASC Rooms lets AI coding tools such as Claude Code, Codex, Copilot CLI,
 OpenCode and Devin CLI share one room, alone or with a team. This package
 installs the nasc-rooms command, with Node inside, and opens nasc-rooms://
 links with it. License: AGPL-3.0-only.
EOF
# xz, which every dpkg reads; Ubuntu's own default, zstd, is unreadable to a dpkg older than Debian 12's.
dpkg-deb --root-owner-group -Zxz --build "$stage" "$out"
