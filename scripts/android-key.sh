#!/usr/bin/env bash
# Makes the key that signs the Android app, once:
#   bash scripts/android-key.sh [folder]        (default ~/tariro-android-key)
#
# Every Android version of Tariro Studio must be signed with this one key: phones refuse an update signed
# with another. Keep two copies of the folder in safe places (a USB stick, a password manager). Never put it
# in the repository, which is public. The two GitHub secrets it writes are for .github/workflows/packages.yml.
set -euo pipefail
folder="${1:-$HOME/tariro-android-key}"
if [ -e "$folder" ]; then
  echo "$folder is already there, so nothing was changed. The key in it must stay the same for every version." >&2
  exit 1
fi
keytool="$(command -v keytool || true)"
[ -x "$HOME/Android/jdk/bin/keytool" ] && keytool="$HOME/Android/jdk/bin/keytool"
[ -n "$keytool" ] || { echo 'Java (keytool) was not found.' >&2; exit 1; }

umask 077
mkdir -p "$folder"
KEY_PASSWORD="$(head -c 24 /dev/urandom | base64 | tr -d '/+=\n')"
export KEY_PASSWORD
"$keytool" -genkeypair -keystore "$folder/tariro-studio.p12" -storetype PKCS12 -alias tariro-studio \
  -keyalg RSA -keysize 4096 -validity 11000 -dname 'CN=Tariro Studio, O=Omorfo Tech Labs, C=ZW' \
  -storepass:env KEY_PASSWORD -keypass:env KEY_PASSWORD
printf '%s' "$KEY_PASSWORD" > "$folder/ANDROID_KEYSTORE_PASSWORD.txt"
base64 -w0 "$folder/tariro-studio.p12" > "$folder/ANDROID_KEYSTORE_BASE64.txt"

cat <<TEXT
The key is in $folder. Now, once:
  1. Copy that folder somewhere safe as well. If it is lost, phones cannot update the app any more.
  2. Open https://github.com/simonmuzariri/Tariro-studio/settings/secrets/actions
  3. Press "New repository secret", twice. The name is the file's name without .txt, the secret is what is in the file:
       ANDROID_KEYSTORE_BASE64      $folder/ANDROID_KEYSTORE_BASE64.txt
       ANDROID_KEYSTORE_PASSWORD    $folder/ANDROID_KEYSTORE_PASSWORD.txt
TEXT
