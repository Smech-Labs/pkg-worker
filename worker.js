// Serves package files straight out of the smech-packages R2 bucket at
// https://pkg.smech.xyz/{pkg}.tar.xz -- matches the flat naming spk's
// fetch_package() already expects, so no path rewriting needed.
function escapeHtml(s) {
  return s.replace(/[&<>"']/g, (c) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
  }[c]));
}

async function renderIndex(env) {
  // A bare visit to pkg.smech.xyz used to 404 outright (the key-parsing
  // logic below treats an empty path as "not found" by design, since
  // this Worker only ever serves flat {pkg}.spkg/{pkg}.tar.xz keys) --
  // confirmed as the actual cause of a real report ("Not Found" in a
  // browser, unlike apt.smech.xyz which is a real aptly+nginx setup with
  // a natural directory listing). Rather than just paper over it with a
  // static placeholder, list the bucket for real: this is the one Worker
  // route that already has full R2 access, so a live index costs nothing
  // extra and is more useful than a static page.
  const listed = await env.PKG_BUCKET.list({ limit: 1000 });
  const rows = listed.objects
    .sort((a, b) => a.key.localeCompare(b.key))
    .map((o) => {
      const sizeKb = (o.size / 1024).toFixed(1);
      return `<tr><td><a href="/${encodeURIComponent(o.key)}">${escapeHtml(o.key)}</a></td>` +
             `<td>${sizeKb} KB</td><td>${o.uploaded.toISOString().slice(0, 10)}</td></tr>`;
    })
    .join("\n");
  const html = `<!doctype html>
<html><head><meta charset="utf-8"><title>pkg.smech.xyz</title>
<style>body{font-family:monospace;margin:2rem}table{border-collapse:collapse}
td{padding:2px 12px 2px 0}</style></head>
<body>
<h1>pkg.smech.xyz</h1>
<p>SmechOS/SmechVisor package repository. Fetch a package directly:
<code>curl -O https://pkg.smech.xyz/&lt;name&gt;.spkg</code></p>
<p>${listed.objects.length} package(s)${listed.truncated ? " (showing first 1000)" : ""}:</p>
<table>${rows}</table>
</body></html>`;
  return new Response(html, {
    headers: { "content-type": "text/html; charset=utf-8" },
  });
}

export default {
  async fetch(request, env) {
    if (request.method !== "GET" && request.method !== "HEAD") {
      return new Response("Method not allowed", { status: 405 });
    }

    const url = new URL(request.url);
    // Strip the leading slash; reject path traversal / nested paths --
    // this repo only ever serves flat `{pkg}.tar.xz` keys.
    const key = url.pathname.replace(/^\/+/, "");
    if (key === "") {
      return renderIndex(env);
    }
    if (key.includes("/") || key.includes("..")) {
      return new Response("Not found", { status: 404 });
    }

    const object = await env.PKG_BUCKET.get(key);
    if (object === null) {
      return new Response("Not found", { status: 404 });
    }

    const headers = new Headers();
    object.writeHttpMetadata(headers);
    headers.set("etag", object.httpEtag);
    headers.set("cache-control", "public, max-age=3600");

    return new Response(request.method === "HEAD" ? null : object.body, {
      headers,
    });
  },
};
