#!/usr/bin/env bash
# Puts the component libraries (symbols and footprints) for the PCB Designer online into the server's data
# folder. Run it once on the server, and again only to change their version:
#   bash /opt/tariro-studio/deploy/pcb-libraries.sh /opt/tariro-data/pcb-libraries
#   pm2 restart tariro-server
# About 450 MB on disk when done. The old libraries stay in use until the new ones are complete.
# Two archives already on the computer can be given after the folder (symbols, then footprints).
#
# The libraries are KiCad's (CC-BY-SA 4.0, with an exception for designs made with them); their licence is
# kept beside them. From version 10 their source keeps each symbol in a file of its own (Device.kicad_symdir/);
# pack() joins them into one file for each library, which is what KiCad installs and the server reads.
set -euo pipefail
version='10.0.9'
symbols_commit='63659d9742145fe38f5a04081971d3ca3944c313'
footprints_commit='eccfd9e53926f0d28096f0b80a9e49ecb21f19f5'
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
# One library's symbols, in the order of their names, between the first file's opening lines and the last ")".
pack() { # folder of symbols, library file
  find "$1" -maxdepth 1 -name '*.kicad_sym' -print0 | LC_ALL=C sort -z | LC_ALL=C xargs -0 cat | LC_ALL=C awk '
    /^\(kicad_symbol_lib/ { inside = 0; files++ }
    /^\t\(symbol / { inside = 1 }
    /^\)/ { next }
    inside || files == 1
    END { print ")" }' > "$2"
}
fetch symbols kicad-symbols "$symbols_commit" "${2:-}" '*.kicad_symdir/*.kicad_sym'
for folder in "$new"/symbols/*.kicad_symdir; do
  pack "$folder" "${folder%.kicad_symdir}.kicad_sym"
  rm -rf "$folder"
done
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
