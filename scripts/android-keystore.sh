#!/usr/bin/env bash
# Create the Android *upload key* for the Content Hub app. Run this once, on your own machine.
#
#   bash scripts/android-keystore.sh
#
# Keep the .jks file and passwords safe (password manager + backup). With Play App Signing,
# Google holds the real signing key; this upload key can be reset via Play support if lost,
# but that takes days. Never commit the .jks file.
set -euo pipefail

OUT="${1:-content-hub-upload.jks}"
ALIAS="upload"

if [ -e "$OUT" ]; then echo "$OUT already exists, not overwriting." >&2; exit 1; fi
read -r -s -p "Choose a keystore password (min 6 chars): " PASS; echo
keytool -genkeypair -v -keystore "$OUT" -storepass "$PASS" -keypass "$PASS" \
  -alias "$ALIAS" -keyalg RSA -keysize 2048 -validity 10000 -dname "CN=Content Hub"

echo
echo "── Upload key SHA-256 fingerprint (for ANDROID_CERT_SHA256 when sideloading test builds):"
keytool -list -v -keystore "$OUT" -storepass "$PASS" -alias "$ALIAS" | grep "SHA256:" | sed 's/.*SHA256: //'
echo
echo "── GitHub repository secrets to add (Settings → Secrets and variables → Actions):"
echo "   ANDROID_KEYSTORE_BASE64   = output of:  base64 -w0 $OUT   (macOS: base64 -i $OUT)"
echo "   ANDROID_KEYSTORE_PASSWORD = the password you just chose"
echo "   ANDROID_KEY_ALIAS         = $ALIAS"
echo "   ANDROID_KEY_PASSWORD      = the password you just chose"
