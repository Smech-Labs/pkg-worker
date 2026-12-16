// Serves package files straight out of the smech-packages R2 bucket at
// https://pkg.smech.xyz/{pkg}.{spkg,tar.xz}.
const securityHeaders = { "x-content-type-options": "nosniff" };
const indexHeaders = {
  ...securityHeaders,
  "content-type": "text/html; charset=utf-8",
  "content-security-policy": "default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'",
};

function isPackageKey(key) {
  // Keep the accepted key format identical for listings and downloads.
  return !key.includes("..") && !/[\/\\\x00-\x1f\x7f]/.test(key) &&
    ((key.length > 5 && key.endsWith(".spkg")) || (key.length > 7 && key.endsWith(".tar.xz")));
}

function notFound(head) {
  return new Response(head ? null : "Not found", {
    status: 404,
    headers: { ...securityHeaders, "content-type": "text/plain; charset=utf-8" },
  });
}

function escapeHtml(s) {
  return s.replace(/[&<>"']/g, (c) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
  }[c]));
}

async function renderIndex(env) {
  const listed = await env.PKG_BUCKET.list({ limit: 1000 });
  const packages = listed.objects.filter((object) => isPackageKey(object.key));
  const rows = packages
    .sort((a, b) => a.key.localeCompare(b.key))
    .map((o) => {
      const sizeKb = (o.size / 1024).toFixed(1);
      return `<tr><td><a href="/${encodeURIComponent(o.key)}">${escapeHtml(o.key)}</a></td>` +
             `<td>${sizeKb} KB</td><td>${o.uploaded.toISOString().slice(0, 10)}</td></tr>`;
    })
    .join("\n");
  const html = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><title>smech-pkg</title>
<style>body{font-family:monospace;margin:2rem}table{border-collapse:collapse}
td{padding:2px 12px 2px 0}</style></head>
<body>
<h1>smech-pkg</h1>
<p>SmechOS/SmechVisor package repository. Fetch a package directly:
<code>curl -O https://pkg.smech.xyz/&lt;name&gt;.spkg</code></p>
<p>${packages.length} package(s)${listed.truncated ? " (listing incomplete)" : ""}:</p>
<table>${rows}</table>
</body></html>`;
  return new Response(html, { headers: indexHeaders });
}

export default {
  async fetch(request, env) {
    if (request.method !== "GET" && request.method !== "HEAD") {
      return new Response("Method not allowed", {
        status: 405, headers: { ...securityHeaders, allow: "GET, HEAD" },
      });
    }

    const head = request.method === "HEAD";
    const { pathname } = new URL(request.url);
    if (pathname === "/") {
      return head ? new Response(null, { headers: indexHeaders }) : renderIndex(env);
    }

    let key;
    try { key = decodeURIComponent(pathname.slice(1)); }
    catch { return notFound(head); }
    if (!isPackageKey(key)) return notFound(head);

    const object = head ? await env.PKG_BUCKET.head(key) : await env.PKG_BUCKET.get(key);
    if (object === null) return notFound(head);

    // R2 upload metadata must not determine how a browser interprets this response.
    return new Response(head ? null : object.body, { headers: {
      ...securityHeaders,
      "content-type": "application/octet-stream",
      "content-disposition": "attachment",
      "content-security-policy": "default-src 'none'; sandbox",
      "content-length": String(object.size),
      etag: object.httpEtag,
      "cache-control": "public, max-age=3600",
    } });
  },
};
