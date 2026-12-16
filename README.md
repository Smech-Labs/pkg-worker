# pkg-worker

Cloudflare Worker that serves `pkg.smech.xyz` — the SmechOS/SmechVisor
package repository `spk` fetches `.spkg`/`.tar.xz` packages from.

Files are served straight out of an R2 bucket (binding `PKG_BUCKET`,
bucket name `smech-packages`) with a flat `{name}.{ext}` key layout —
no nested paths, matching what `spk install <name>` requests.

A visit to `https://pkg.smech.xyz/` renders the **smech-pkg** index (name,
size, upload date). The index uses one bounded R2 listing and indicates
when results are incomplete. The root serves flat packages and recognized
indexes. `/spk/rc4/` serves its own flat packages and indexes;
`/spk/ssincl/` serves the native stage0 package hierarchy and explicitly
allowed snapshot metadata. The browser index links to both folders and
supports navigation through the stage0 package tree. Legacy flat URLs
fall back to `/spk/rc4/` when the object has moved. No other bucket
prefixes are exposed.
Package leaf names cannot contain slashes, backslashes, ASCII control
characters, or `..`; other characters work in URL-encoded links.
Downloads are served as attachments rather than using upload-supplied
HTTP headers. Keep private objects in a separate bucket; this Worker is
a public package endpoint, not an authorization layer.

## Test

```sh
node --test worker.test.mjs
```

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
