#!/usr/bin/env bash
# Puts the Google, Facebook and GitHub sign-in keys into the server's env file. Run by deploy.yml on the
# server, with "NAME=value" lines on its input. Only the block between the two marks is replaced: anything
# else in the file stays. With no lines, the file is left as it is.
set -euo pipefail
file="${1:?the env file}"
keys="$(cat)"
[ -n "$keys" ] || { echo 'No sign-in keys given: nothing changed.'; exit 0; }
umask 077
touch "$file"
old="$(sed '/^# BEGIN sign-in keys/,/^# END sign-in keys/d' "$file")"
{
  [ -z "$old" ] || printf '%s\n' "$old"
  printf '# BEGIN sign-in keys (written by the deploy from the GitHub secrets)\n%s\n# END sign-in keys\n' "$keys"
} > "$file.new"
# Into the same file, so its owner and permissions stay.
cat "$file.new" > "$file"
rm -f "$file.new"
chmod 600 "$file" || true
echo "Sign-in keys set: $(printf '%s\n' "$keys" | cut -d= -f1 | tr '\n' ' ')"
