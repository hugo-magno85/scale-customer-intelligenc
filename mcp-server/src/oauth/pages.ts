/** Páginas HTML do login do conector (servidas pelo próprio MCP). Todo texto dinâmico é escapado. */
export const esc = (v: unknown) =>
  String(v ?? "").replace(
    /[&<>"']/g,
    (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!,
  );

export function page(title: string, body: string) {
  return `<!doctype html><html lang="pt-BR"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex">
<title>${esc(title)} · Scale</title>
<style>
:root{--brand:#2b47ff;--ink:#0f1222;--soft:#5b6178;--line:#e3e6f0;--bg:#f5f7ff;--ok:#0f9d58;--risk:#e5484d}
*{box-sizing:border-box}body{margin:0;font:15px/1.5 system-ui,-apple-system,Segoe UI,Roboto,sans-serif;color:var(--ink);
background:radial-gradient(1200px 600px at 10% -10%,#dfe5ff,transparent),radial-gradient(900px 500px at 110% 10%,#ffe6f3,transparent),var(--bg);
min-height:100vh;display:flex;align-items:center;justify-content:center;padding:16px}
.card{width:100%;max-width:440px;background:#fff;border:1px solid var(--line);border-radius:18px;padding:28px;box-shadow:0 10px 40px rgba(43,71,255,.08)}
.logo{display:flex;align-items:center;gap:10px;font-weight:700;margin-bottom:18px}
.dot{width:28px;height:28px;border-radius:9px;background:linear-gradient(135deg,var(--brand),#a855f7)}
h1{font-size:20px;margin:0 0 6px}p{margin:0 0 14px;color:var(--soft)}
label{display:block;font-weight:600;font-size:14px;margin:12px 0 6px}
input[type=email],input[type=password]{width:100%;padding:11px 12px;border:1px solid var(--line);border-radius:10px;font:inherit}
input:focus{outline:2px solid var(--brand);border-color:transparent}
.btn{display:block;width:100%;margin-top:18px;padding:12px;border:0;border-radius:10px;background:var(--brand);color:#fff;font:600 15px system-ui;cursor:pointer}
.btn.ghost{background:transparent;color:var(--ink);border:1px solid var(--line);margin-top:10px}
.opt{display:flex;gap:10px;align-items:center;border:1px solid var(--line);border-radius:10px;padding:10px 12px;margin-top:8px;font-weight:500}
ul{margin:6px 0 14px;padding-left:18px;color:var(--ink)}li{margin:3px 0}
.err{background:#fff1f1;border:1px solid #ffd0d0;color:var(--risk);padding:10px 12px;border-radius:10px;margin-bottom:12px;font-size:14px}
.note{background:#f0f3ff;border:1px solid #d9e0ff;padding:10px 12px;border-radius:10px;font-size:13px;color:var(--ink);margin:10px 0}
small{color:var(--soft)}
</style></head><body><main class="card"><div class="logo"><span class="dot"></span>Scale Customer Intelligence</div>${body}</main></body></html>`;
}

export const errorBox = (msg?: string) => (msg ? `<div class="err" role="alert">${esc(msg)}</div>` : "");
export const hidden = (flow: string) => `<input type="hidden" name="flow" value="${esc(flow)}">`;
