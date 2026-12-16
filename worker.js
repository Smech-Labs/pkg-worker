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

const indexes = new Set(["index.meta", "index.meta.sig", "index.txt", "index.txt.sig"]);
const snapshotMetadata = new Set(["index.txt", "index.txt.sig", "boot0.public", "SHA256SUMS", "dag.toml", "stage0.lock", "gate-report.txt", "provenance.txt"]);
const folderLinks = new Map([
  ["", ["spk/"]], ["spk/", ["spk/rc4/", "spk/ssincl/"]],
  ["spk/rc4/", []], ["spk/ssincl/", []], ["spk/ssincl/records/", []],
]);

function isPublicFolder(key) {
  return folderLinks.has(key) || (!key.includes("..") &&
    /^spk\/ssincl\/pkgs\/(?:[A-Za-z0-9][A-Za-z0-9+._~-]*\/){0,5}(?![\s\S])/.test(key));
}

function href(key) {
  return "/" + key.split("/").map(encodeURIComponent).join("/");
}

function isPublicKey(key) {
  if (indexes.has(key) || isPackageKey(key)) return true;
  if (key.startsWith("spk/rc4/")) {
    const leaf = key.slice("spk/rc4/".length);
    return indexes.has(leaf) || isPackageKey(leaf);
  }
  if (!key.startsWith("spk/ssincl/") || key.includes("..") || /[\x00-\x1f\x7f\\]/.test(key)) return false;
  const path = key.slice("spk/ssincl/".length);
  if (snapshotMetadata.has(path) || /^records\/[0-9a-f]{64}\.toml(?:\.sig)?$/.test(path)) return true;
  const parts = path.split("/");
  return parts.length === 7 && parts[0] === "pkgs" &&
    parts.slice(1, 6).every((part) => /^[A-Za-z0-9][A-Za-z0-9+._~-]*$/.test(part)) &&
    parts[6].endsWith(".spkg") && isPackageKey(parts[6]);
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

async function renderIndex(env, prefix) {
  const listed = prefix === "spk/" ? { objects: [], delimitedPrefixes: [], truncated: false }
    : await env.PKG_BUCKET.list({ prefix, delimiter: "/", limit: 1000 });
  const folders = [...new Set([...(folderLinks.get(prefix) ?? []), ...listed.delimitedPrefixes.filter(isPublicFolder)])].sort();
  const objects = listed.objects.filter((object) => prefix ? isPublicKey(object.key) : isPackageKey(object.key));
  const folderRows = folders.map((key) => `<tr><td><a href="${href(key)}">${escapeHtml(key.slice(prefix.length))}</a></td><td>Folder</td></tr>`);
  const rows = objects
    .sort((a, b) => a.key.localeCompare(b.key))
    .map((o) => {
      const sizeKb = (o.size / 1024).toFixed(1);
      return `<tr><td><a href="${href(o.key)}">${escapeHtml(o.key.slice(prefix.length))}</a></td>` +
             `<td>${sizeKb} KB</td><td>${o.uploaded.toISOString().slice(0, 10)}</td></tr>`;
    })
    .join("\n");
  const parent = prefix.slice(0, prefix.lastIndexOf("/", prefix.length - 2) + 1);
  const html = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><title>smech-pkg</title>
<style>body{font-family:monospace;margin:2rem}table{border-collapse:collapse}
td{padding:2px 12px 2px 0}</style></head>
<body>
<h1>smech-pkg</h1>
<p>SmechOS/SmechVisor package repository. Fetch a package directly:
<code>curl -O https://pkg.smech.xyz/&lt;name&gt;.spkg</code></p>
${prefix ? `<p><a href="${href(parent)}">Parent directory</a> · ${escapeHtml(href(prefix))}</p>` : ""}
<p>${folders.length} folder(s), ${objects.length} file(s)${listed.truncated ? " (listing incomplete)" : ""}:</p>
<table>${folderRows.join("\n")}${rows}</table>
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
    let key;
    try { key = decodeURIComponent(pathname.slice(1)); }
    catch { return notFound(head); }
    if (isPublicFolder(key)) {
      return head ? new Response(null, { headers: indexHeaders }) : renderIndex(env, key);
    }
    if (!isPublicKey(key)) return notFound(head);

    const lookup = (path) => head ? env.PKG_BUCKET.head(path) : env.PKG_BUCKET.get(path);
    let object = await lookup(key);
    // Keep existing clients working after the flat objects move to RC4.
    if (object === null && !key.includes("/")) object = await lookup(`spk/rc4/${key}`);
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
