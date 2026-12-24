#!/bin/sh
# Starts Peal, or updates it, with the newest published image. It first checks that
# Peal's own release workflow built that image, then keeps its digest in .env, so a
# restart never runs another one. `./update.sh 1.2.3` picks a version.
set -eu
cd "$(dirname "$0")"

repository=ghcr.io/peal-social/peal
signer='^https://github\.com/peal-social/peal/\.github/workflows/app-images\.yml@refs/(heads/main|tags/v[^/]+)$'
cosign=ghcr.io/sigstore/cosign/cosign:v3.1.7@sha256:14c59b6bf8c81a92558aef3628978860e0ca4997797cff8d1bb363d61266134d

if [ ! -f .env ]; then
  echo "Create .env first. SELF_HOST.md shows what goes in it." >&2
  exit 1
fi

digest="$(docker buildx imagetools inspect "$repository:${1:-latest}" --format '{{.Manifest.Digest}}')"
image="$repository@$digest"

if ! docker run --rm "$cosign" verify-attestation \
  --type slsaprovenance1 \
  --certificate-oidc-issuer https://token.actions.githubusercontent.com \
  --certificate-identity-regexp "$signer" \
  "$image" >/dev/null; then
  echo "Could not confirm that Peal's release workflow built $image. Nothing was changed." >&2
  exit 1
fi

# Written next to .env and then moved, so an interrupted update never loses a secret.
umask 077
{
  grep -v '^PEAL_IMAGE=' .env || true
  echo "PEAL_IMAGE=$image"
} >.env.new
mv .env.new .env

docker compose pull
docker compose up -d
