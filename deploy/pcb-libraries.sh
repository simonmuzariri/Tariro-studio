#!/usr/bin/env bash
# Puts the component libraries (symbols and footprints) for the PCB Designer online into the server's data
# folder. Run it once on the server, and again only to change their version:
#   bash /opt/tariro-studio/deploy/pcb-libraries.sh /opt/tariro-data/pcb-libraries
#   pm2 restart tariro-server
# About 450 MB on disk when done. The old libraries stay in use until the new ones are complete.
# Two archives already on the computer can be given after the folder (symbols, then footprints).
#
# The libraries are KiCad's (CC-BY-SA 4.0, with an exception for designs made with them); their licence is
# kept beside them. Version 9, not 10: from 10 on, their source keeps each symbol in a file of its own,
# which the server does not read.
set -euo pipefail
version='9.0.9.1'
symbols_commit='ad36cd14bcd1b1cd0484f629ccdd3481366f74f3'
footprints_commit='2b941bf1d97862be429793b46fd52a5add09a2fc'
target="${1:?the folder for the libraries}"
target="${target%/}"

mkdir -p "$(dirname "$target")"
new="$(mktemp -d "$target.new.XXXXXX")"
trap 'rm -rf "$new"' EXIT

fetch() { # kind, project, commit, an archive already here
  local archive="${4:-}"
  if [ -z "$archive" ]; then
    archive="$new/$1.tar.gz"
    echo "Downloading the $1 ($version)…"
    curl -fL --retry 3 --no-progress-meter -o "$archive" "https://gitlab.com/kicad/libraries/$2/-/archive/$3/$2-$3.tar.gz"
  fi
  mkdir "$new/$1"
  tar -xzf "$archive" -C "$new/$1" --strip-components=1 --no-same-owner --wildcards "*/$5" '*/LICENSE*'
  rm -f "$new/$1.tar.gz"
}
fetch symbols kicad-symbols "$symbols_commit" "${2:-}" '*.kicad_sym'
fetch footprints kicad-footprints "$footprints_commit" "${3:-}" '*.pretty/*.kicad_mod'

symbols="$(find "$new/symbols" -maxdepth 1 -name '*.kicad_sym' | wc -l)"
footprints="$(find "$new/footprints" -maxdepth 1 -name '*.pretty' | wc -l)"
if [ "$symbols" -lt 100 ] || [ "$footprints" -lt 100 ]; then
  echo "Only $symbols symbol and $footprints footprint libraries were found, so nothing was changed." >&2
  exit 1
fi
chmod -R a+rX "$new"
# Only what this script put there is replaced.
mkdir -p "$target"
for kind in symbols footprints; do
  [ ! -e "$target/$kind" ] || mv "$target/$kind" "$new/old-$kind"
  mv "$new/$kind" "$target/$kind"
done
echo "$symbols symbol and $footprints footprint libraries are in $target. Now run: pm2 restart tariro-server"
