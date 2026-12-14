/**
 * Digital Asset Links: proves to Android that the Content Hub app and this domain belong
 * together, so the app opens full-screen without a browser address bar.
 *
 * ANDROID_PACKAGE_NAME   e.g. com.yourcompany.contenthub (must match android/twa.properties)
 * ANDROID_CERT_SHA256    SHA-256 fingerprint(s) of the signing certificate, comma-separated.
 *                        With Play App Signing, add the "App signing key" fingerprint from
 *                        Play Console → Test and release → App integrity (and your upload key
 *                        fingerprint if you also sideload builds).
 */
export function GET() {
  const pkg = process.env.ANDROID_PACKAGE_NAME;
  const fingerprints = (process.env.ANDROID_CERT_SHA256 ?? "")
    .split(",")
    .map((f) => f.trim().toUpperCase())
    .filter(Boolean);
  const body =
    pkg && fingerprints.length
      ? [
          {
            relation: ["delegate_permission/common.handle_all_urls"],
            target: { namespace: "android_app", package_name: pkg, sha256_cert_fingerprints: fingerprints },
          },
        ]
      : [];
  return Response.json(body, { headers: { "cache-control": "public, max-age=3600" } });
}
