// Bajar: Cloudflare Worker. Rutas: /api/info?url=...  y  /api/dl?u=...
const CORS = { "access-control-allow-origin": "*", "access-control-expose-headers": "content-length" };

export default {
  async fetch(req, env) {
    if (env && env.IG_DOC_ID) DOC_ID = env.IG_DOC_ID;
    if (req.method === "OPTIONS") return new Response(null, { headers: { ...CORS, "access-control-allow-methods": "GET" } });
    const p = new URL(req.url).pathname;
    if (p.endsWith("/api/info")) return handleInfo(req);
    if (p.endsWith("/api/dl")) return handleDl(req);
    if (p.endsWith("/api/fbdebug")) return fbDiag(req);
    return new Response("Bajar API OK", { headers: CORS });
  },
};

// Extrae los medios (video/imagen/carrusel) de un link de Instagram o Facebook.
const IG_APP_ID = "936619743392459";
// doc_id de Instagram: si deja de funcionar, agrega la variable IG_DOC_ID en Settings del Worker.
let DOC_ID = "";
const UA_MOBILE =
  "Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1";
const UA_DESKTOP =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36";

const json = (data, status = 200) =>
  new Response(JSON.stringify(data), {
    status,
    headers: { "content-type": "application/json", "cache-control": "no-store", ...CORS },
  });

async function handleInfo(req) {
  let raw = new URL(req.url).searchParams.get("url") || "";
  const found = raw.match(/https?:\/\/\S+/);
  if (!found) return json({ error: "Pega un link válido." }, 400);
  let link = found[0];

  try {
    // Links cortos / de compartir: seguir la redirección
    if (/instagram\.com\/share\//i.test(link)) {
      const r = await fetch(link, { redirect: "follow", headers: { "user-agent": UA_DESKTOP } });
      link = r.url;
    }
    const host = new URL(link).hostname;
    if (/instagram\.com$/i.test(host)) return json(await instagram(link));
    if (/(facebook\.com|fb\.com|fb\.watch)$/i.test(host)) return json(await facebook(link));
    return json({ error: "Solo links de Instagram o Facebook." }, 400);
  } catch (e) {
    return json({ error: e.message || "No se pudo obtener el contenido." }, 502);
  }
};

async function instagram(link) {
  lastDebug = [];
  const m = link.match(/\/(?:p|reel|reels|tv)\/([A-Za-z0-9_-]+)/);
  if (!m) throw new Error("No encontré el ID del post en el link.");
  const sc = m[1];

  const media = (await igEmbed(sc)) || (await igGraphql(sc));
  if (!media) throw new Error("Instagram no devolvió el contenido (¿cuenta privada o post borrado?). [" + lastDebug.join(",") + "]");
  return media;
}

// Token CSRF que Instagram pide desde 2026 (se obtiene de la página principal).
async function igCsrf() {
  try {
    const r = await fetch("https://www.instagram.com/", { headers: { "user-agent": UA_DESKTOP } });
    const c = (r.headers.get("set-cookie") || "").match(/csrftoken=([^;]+)/);
    return c ? c[1] : "";
  } catch { return ""; }
}

// IDs de consulta conocidos; se prueban en orden. IG_DOC_ID (variable del Worker) va primero.
const DOC_IDS = ["9510064595728286", "27128499623469141", "8845758582119845"];
let lastDebug = [];

async function igGraphql(sc) {
  const csrf = await igCsrf();
  const ids = [...new Set([DOC_ID, ...DOC_IDS].filter(Boolean))];
  for (const id of ids) {
    const body = new URLSearchParams({
      variables: JSON.stringify({ shortcode: sc, fetch_tagged_user_count: null, hoisted_comment_id: null, hoisted_reply_id: null }),
      doc_id: id,
    });
    try {
      const r = await fetch("https://www.instagram.com/graphql/query", {
        method: "POST",
        headers: {
          "user-agent": UA_DESKTOP,
          "content-type": "application/x-www-form-urlencoded",
          "x-ig-app-id": IG_APP_ID,
          "x-csrftoken": csrf,
          "x-requested-with": "XMLHttpRequest",
          cookie: csrf ? `csrftoken=${csrf}` : "",
          origin: "https://www.instagram.com",
          referer: `https://www.instagram.com/p/${sc}/`,
        },
        body,
      });
      lastDebug.push(`${id}:${r.status}`);
      if (!r.ok) continue;
      const d = await r.json().catch(() => null);
      const out = parseLegacy(d?.data?.xdt_shortcode_media, sc) || parseV1(d?.data?.xdt_api__v1__media__shortcode__web_info?.items?.[0], sc);
      if (out && out.items.length) return out;
    } catch (e) { lastDebug.push(`${id}:err`); }
  }
  return null;
}

// Formato GraphQL clásico (xdt_shortcode_media)
function parseLegacy(p, sc) {
  if (!p) return null;
  const pick = (n) =>
    n.is_video
      ? { type: "video", url: n.video_url, thumb: n.display_url }
      : { type: "image", url: n.display_resources?.at(-1)?.src || n.display_url, thumb: n.display_url };
  const items = p.edge_sidecar_to_children?.edges?.length
    ? p.edge_sidecar_to_children.edges.map((e) => pick(e.node))
    : [pick(p)];
  return {
    source: "instagram", id: sc,
    author: p.owner?.username || "",
    caption: p.edge_media_to_caption?.edges?.[0]?.node?.text || "",
    items: items.filter((i) => i.url),
  };
}

// Formato v1 (PolarisPostRootQuery)
function parseV1(m, sc) {
  if (!m) return null;
  const pick = (n) => {
    const img = n.image_versions2?.candidates?.[0]?.url || "";
    return n.video_versions?.length
      ? { type: "video", url: n.video_versions[0].url, thumb: img }
      : { type: "image", url: img, thumb: img };
  };
  const items = m.carousel_media?.length ? m.carousel_media.map(pick) : [pick(m)];
  return {
    source: "instagram", id: sc,
    author: m.user?.username || m.owner?.username || "",
    caption: m.caption?.text || "",
    items: items.filter((i) => i.url),
  };
}

// Método principal: página embebida pública (trae carruseles completos, sin sesión).
async function igEmbed(sc) {
  for (const ua of [UA_MOBILE, UA_DESKTOP]) {
    const out = await igEmbedWith(sc, ua);
    if (out) return out;
  }
  return null;
}

async function igEmbedWith(sc, ua) {
  const r = await fetch(`https://www.instagram.com/p/${sc}/embed/captioned/`, { headers: { "user-agent": ua, "accept-language": "es-MX,es;q=0.9" } });
  const html = r.ok ? await r.text() : "";
  lastDebug.push(`embed:${r.status}:${html.length}:${html.includes("contextJSON") ? "ctx" : "-"}`);
  if (!html) return null;

  // 1) JSON completo del post (contextJSON → gql_data.shortcode_media)
  const ctx = html.match(/"contextJSON":"((?:\\.|[^"\\])*)"/);
  if (ctx) {
    try {
      const o = JSON.parse(JSON.parse(`"${ctx[1]}"`));
      const out = parseLegacy(o?.gql_data?.shortcode_media, sc);
      if (out && out.items.length) return out;
    } catch {}
  }

  // 2) Respaldo mínimo: un solo video o imagen
  const clean = (u) => u.replace(/\\+\//g, "/").replace(/\\+u0026/g, "&").replace(/\\+/g, "");
  const vm = html.match(/video_url\\*":\\*"(https:[^"]+?)\\*"/);
  const img = html.match(/class="EmbeddedMediaImage"[^>]*src="([^"]+)"/);
  const items = [];
  if (vm) items.push({ type: "video", url: clean(vm[1]), thumb: img ? decode(img[1]) : "" });
  else if (img) items.push({ type: "image", url: decode(img[1]), thumb: decode(img[1]) });
  if (!items.length) return null;
  return { source: "instagram", id: sc, author: "", caption: "", items };
}

// Facebook: prueba varias identidades y la página pública para insertar videos.
const UA_FBBOT = "facebookexternalhit/1.1 (+http://www.facebook.com/externalhit_uatext.php)";
let fbDebug = [];

function fbGrab(html) {
  const pats = [
    /"browser_native_hd_url":"([^"]+)"/, /"playable_url_quality_hd":"([^"]+)"/, /"hd_src":"([^"]+)"/, /hd_src:"([^"]+)"/,
    /"browser_native_sd_url":"([^"]+)"/, /"playable_url":"([^"]+)"/, /"sd_src":"([^"]+)"/, /sd_src:"([^"]+)"/,
    /<meta property="og:video(?::secure_url|:url)?" content="([^"]+)"/,
  ];
  for (const re of pats) {
    const m = html.match(re);
    if (m && m[1] && m[1] !== "null") {
      let u = m[1];
      try { u = JSON.parse(`"${u}"`); } catch {}
      u = decode(u);
      if (/^https:\/\//.test(u)) return u;
    }
  }
  return null;
}

function fbVideoId(str) {
  const m =
    str.match(/\/(?:reel|videos|watch\/?\?v=|video\.php\?v=)\/?(\d{6,})/) ||
    str.match(/[?&]v=(\d{6,})/) ||
    str.match(/"video_id":"(\d{6,})"/) ||
    str.match(/"videoId":"(\d{6,})"/);
  return m ? m[1] : null;
}

const fbDecode = (u) => { let x = u; for (let i = 0; i < 3; i++) { try { x = decodeURIComponent(x); } catch { break; } } return x; };

async function fbFetch(url, ua, tag) {
  try {
    // Primero sin seguir redirecciones: el destino (o el "next=" del login) trae el número del video
    const h = await fetch(url, { redirect: "manual", headers: { "user-agent": ua } }).catch(() => null);
    const loc = h && h.headers.get("location");
    if (loc) fbDebug.push(`${tag}-loc:${fbVideoId(fbDecode(loc)) || "?"}`);
    const r = await fetch(url, {
      redirect: "follow",
      headers: { "user-agent": ua, "accept-language": "es-MX,es;q=0.9,en;q=0.8", accept: "text/html,application/xhtml+xml" },
    });
    const html = await r.text();
    fbDebug.push(`${tag}:${r.status}:${html.length}${/login/.test(r.url) ? ":login" : ""}`);
    return { html, final: fbDecode((loc || "") + " " + r.url) };
  } catch { fbDebug.push(`${tag}:err`); return { html: "", final: url }; }
}

async function facebook(link) {
  fbDebug = [];
  let id = fbVideoId(link);
  let thumb = "";

  // 1) La página directa, con varias identidades
  for (const [ua, tag] of [[UA_FBBOT, "bot"], [UA_MOBILE, "mob"], [UA_DESKTOP, "desk"]]) {
    const { html, final } = await fbFetch(link, ua, tag);
    id = id || fbVideoId(final) || fbVideoId(html);
    const og = html.match(/<meta property="og:image" content="([^"]+)"/);
    if (og && !thumb) thumb = decode(og[1]);
    const v = fbGrab(html);
    if (v) return fbOut(v, thumb, id);
  }

  // 2) Página pública para insertar videos
  const hrefs = [];
  if (id) hrefs.push(`https://www.facebook.com/reel/${id}`, `https://www.facebook.com/watch/?v=${id}`);
  hrefs.push(link);
  for (const h of hrefs) {
    const { html } = await fbFetch(`https://www.facebook.com/plugins/video.php?href=${encodeURIComponent(h)}&show_text=false`, UA_DESKTOP, "plugin");
    const v = fbGrab(html);
    if (v) return fbOut(v, thumb, id);
  }

  throw new Error("Facebook no expuso el video (puede requerir sesión o ser privado). [" + (id ? "id:" + id + "," : "") + fbDebug.join(",") + "]");
}

// Diagnóstico: qué responde Facebook a cada identidad
async function fbDiag(req) {
  const url = new URL(req.url).searchParams.get("url");
  const uas = {
    fbbot: UA_FBBOT,
    whatsapp: "WhatsApp/2.24.6.77 i",
    twitter: "Twitterbot/1.0",
    telegram: "TelegramBot (like TwitterBot)",
    slack: "Slackbot-LinkExpanding 1.0 (+https://api.slack.com/robots)",
    google: "Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)",
    iphone: UA_MOBILE,
  };
  const out = {};
  for (const [k, ua] of Object.entries(uas)) {
    try {
      const h = await fetch(url, { redirect: "manual", headers: { "user-agent": ua } });
      const loc = h.headers.get("location") || "";
      const r = await fetch(url, { redirect: "follow", headers: { "user-agent": ua, "accept-language": "es-MX,es;q=0.9" } });
      const html = await r.text();
      const og = (n) => (html.match(new RegExp(`<meta property="og:${n}" content="([^"]+)"`)) || [])[1] || "";
      out[k] = {
        s: h.status, loc: fbDecode(loc).slice(0, 160), final: fbDecode(r.url).slice(0, 160), len: html.length,
        ogUrl: decode(og("url")).slice(0, 160), ogVideo: !!og("video") || !!og("video:url"), grab: !!fbGrab(html),
        ids: [...new Set(html.match(/\b\d{15,17}\b/g) || [])].slice(0, 6),
      };
    } catch (e) { out[k] = { err: e.message }; }
  }
  return json(out);
}

function fbOut(url, thumb, id) {
  return { source: "facebook", id: id || String(Date.now()), author: "", caption: "", items: [{ type: "video", url, thumb }] };
}

const decode = (s) => s.replace(/&amp;/g, "&");

// Proxy de descarga: solo CDN de Meta, para forzar "guardar" en el celular.
const ALLOWED_HOSTS = /(^|\.)(cdninstagram\.com|fbcdn\.net|fbsbx\.com)$/i;

async function handleDl(req) {
  const p = new URL(req.url).searchParams;
  let target;
  try { target = new URL(p.get("u")); } catch { return new Response("URL inválida", { status: 400, headers: CORS }); }
  if (target.protocol !== "https:" || !ALLOWED_HOSTS.test(target.hostname))
    return new Response("Host no permitido", { status: 400, headers: CORS });

  const r = await fetch(target, {
    headers: {
      "user-agent": "Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1",
      referer: "https://www.instagram.com/",
    },
  });
  if (!r.ok) return new Response(`Error ${r.status}`, { status: 502, headers: CORS });

  const name = (p.get("name") || "media").replace(/[^\w.-]/g, "_");
  const headers = {
    "content-type": r.headers.get("content-type") || "application/octet-stream",
    "cache-control": "no-store",
    ...CORS,
  };
  if (p.get("inline") !== "1") headers["content-disposition"] = `attachment; filename="${name}"`;
  if (r.headers.get("content-length")) headers["content-length"] = r.headers.get("content-length");
  return new Response(r.body, { headers });
};

