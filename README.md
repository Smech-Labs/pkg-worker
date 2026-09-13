# pkg-worker

Cloudflare Worker that serves `pkg.smech.xyz` — the SmechOS/SmechVisor
package repository `spk` fetches `.spkg`/`.tar.xz` packages from.

Files are served straight out of an R2 bucket (binding `PKG_BUCKET`,
bucket name `smech-packages`) with a flat `{name}.{ext}` key layout —
no nested paths, matching what `spk install <name>` requests.

A bare visit to `https://pkg.smech.xyz/` renders a live index of every
object currently in the bucket (name, size, upload date) instead of a
bare 404, since this route already has full R2 access and a static
placeholder would be strictly less useful.

## Deploy

```sh
npm install -g wrangler   # if not already installed
wrangler login
wrangler deploy
```

## Bucket setup (one-time)

```sh
wrangler r2 bucket create smech-packages
```

Packages get uploaded to the bucket separately (not part of this repo) —
see `spk-compile`'s `phase_bundle_packages`/`phase_bundle_spkg_packages`
for how they're built.
