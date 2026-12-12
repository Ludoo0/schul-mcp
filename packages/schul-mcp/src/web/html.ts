/**
 * Minimal server-rendered HTML: one inline stylesheet (allowed by its CSP hash), no scripts,
 * no external resources. All dynamic values go through esc().
 */
import { createHash } from "node:crypto";

const STYLE = `
:root{color-scheme:light dark;--fg:#1d1d1f;--muted:#6e6e73;--bg:#f5f5f7;--card:#fff;--line:#d2d2d7;--accent:#3b5bdb;--err:#c92a2a;--ok:#2b8a3e}
@media (prefers-color-scheme:dark){:root{--fg:#f5f5f7;--muted:#a1a1a6;--bg:#1c1c1e;--card:#2c2c2e;--line:#3a3a3c;--accent:#748ffc;--err:#ff8787;--ok:#69db7c}}
*{box-sizing:border-box}
body{margin:0;font:16px/1.5 system-ui,-apple-system,"Segoe UI",sans-serif;color:var(--fg);background:var(--bg)}
main{max-width:34rem;margin:0 auto;padding:1.5rem 1rem 3rem}
h1{font-size:1.5rem;margin:.5rem 0 1rem}h2{font-size:1.1rem;margin:1.5rem 0 .5rem}
.card{background:var(--card);border:1px solid var(--line);border-radius:12px;padding:1rem 1.1rem;margin:1rem 0}
label{display:block;font-weight:600;margin:.8rem 0 .25rem}
.hint{color:var(--muted);font-size:.9rem;margin:.25rem 0}
input[type=text],input[type=password],input[type=url]{width:100%;padding:.6rem .7rem;border:1px solid var(--line);border-radius:8px;font:inherit;background:transparent;color:inherit}
.check{display:flex;gap:.6rem;align-items:flex-start;font-weight:400}.check input{margin-top:.3rem}
button{font:inherit;font-weight:600;border:0;border-radius:8px;padding:.7rem 1.1rem;background:var(--accent);color:#fff;cursor:pointer;margin:.8rem .4rem 0 0}
button.secondary{background:transparent;color:var(--fg);border:1px solid var(--line)}
button.danger{background:var(--err)}
.error{border-color:var(--err);color:var(--err)}.okmsg{border-color:var(--ok);color:var(--ok)}
.client{font-weight:700}
ul{padding-left:1.2rem}li{margin:.3rem 0}
.status{font-size:.9rem;padding:.1rem .5rem;border-radius:99px;border:1px solid var(--line)}
footer{color:var(--muted);font-size:.85rem;margin-top:2rem}footer a{color:inherit}
`;

const STYLE_HASH = `sha256-${createHash("sha256").update(STYLE).digest("base64")}`;

export function esc(v: unknown): string {
  return String(v ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

export type PageOptions = {
  status?: number;
  /** Additional origins allowed as form targets / redirect targets after a form post (OAuth callback). */
  formTargets?: string[];
  headers?: Record<string, string>;
};

export function page(title: string, body: string, opts: PageOptions = {}): Response {
  const html = `<!DOCTYPE html>
<html lang="de"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="robots" content="noindex"><title>${esc(title)} – Schule</title><style>${STYLE}</style></head>
<body><main><h1>${esc(title)}</h1>${body}
<footer><a href="/">Start</a> · <a href="/account">Konto verwalten</a> · <a href="/datenschutz">Datenschutz</a></footer></main></body></html>`;
  const formAction = ["'self'", ...(opts.formTargets ?? [])].join(" ");
  return new Response(html, {
    status: opts.status ?? 200,
    headers: {
      "content-type": "text/html; charset=utf-8",
      "content-security-policy": `default-src 'none'; style-src '${STYLE_HASH}'; img-src 'self' data:; form-action ${formAction}; frame-ancestors 'none'; base-uri 'none'`,
      "x-content-type-options": "nosniff",
      // Not "no-referrer": with it browsers send `Origin: null` on our own form posts, which the Origin check rejects.
      // "same-origin" still sends no referrer to other sites.
      "referrer-policy": "same-origin",
      "cache-control": "no-store",
      ...opts.headers,
    },
  });
}

export function messageBox(kind: "error" | "ok", text: string): string {
  return `<div class="card ${kind === "error" ? "error" : "okmsg"}" role="${kind === "error" ? "alert" : "status"}">${esc(text)}</div>`;
}

export function hidden(name: string, value: string): string {
  return `<input type="hidden" name="${esc(name)}" value="${esc(value)}">`;
}

/** Fields for connecting itslearning and/or Untis (secrets are never echoed back). */
export function accountFields(values: { itslUrl?: string; itslUser?: string } = {}, opts: { required?: boolean } = {}): string {
  return `
<div class="card">
  <h2>itslearning</h2>
  <p class="hint">Nur für Schulen, bei denen du dich bei itslearning direkt mit Benutzername und Passwort anmeldest (nicht über Microsoft/Google).</p>
  <label for="itsl_url">Adresse deiner Schule</label>
  <input id="itsl_url" name="itsl_url" type="url" inputmode="url" placeholder="https://deineschule.itslearning.com" value="${esc(values.itslUrl)}" autocomplete="url">
  <label for="itsl_user">Benutzername</label>
  <input id="itsl_user" name="itsl_user" type="text" autocomplete="username" autocapitalize="none" value="${esc(values.itslUser)}">
  <label for="itsl_password">Passwort</label>
  <input id="itsl_password" name="itsl_password" type="password" autocomplete="current-password">
  <p class="hint">Das Passwort wird nur einmal zum Anmelden benutzt und nicht gespeichert.</p>
</div>
<div class="card">
  <h2>Untis</h2>
  <p class="hint">WebUntis im Browser → Profil → <b>Freigaben</b> → beim QR-Code für Untis Mobile auf <b>Anzeigen</b>. Den Link unter dem QR-Code (beginnt mit <code>untis://setschool?</code>) komplett kopieren.</p>
  <label for="untis_qr">Link aus dem QR-Code</label>
  <input id="untis_qr" name="untis_qr" type="password" autocomplete="off" placeholder="untis://setschool?url=…">
</div>
${opts.required ? '<p class="hint">Fülle mindestens eins von beidem aus.</p>' : ""}`;
}
