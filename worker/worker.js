// Bajar: Cloudflare Worker. Rutas: /api/info?url=...  y  /api/dl?u=...
const CORS = { "access-control-allow-origin": "*", "access-control-expose-headers": "content-length" };

export default {
  async fetch(req, env) {
    if (env && env.IG_DOC_ID) DOC_ID = env.IG_DOC_ID;
    if (req.method === "OPTIONS") return new Response(null, { headers: { ...CORS, "access-control-allow-methods": "GET" } });
    const p = new URL(req.url).pathname;
    if (p.endsWith("/api/info")) return handleInfo(req);
    if (p.endsWith("/api/dl")) return handleDl(req);
    return new Response("Bajar API OK", { headers: CORS });
  },
};

// Extrae los medios (video/imagen/carrusel) de un link de Instagram o Facebook.
const IG_APP_ID = "936619743392459";
// doc_id de la consulta pública de Instagram. Si deja de funcionar, cámbialo en
// Netlify > Site settings > Environment variables > IG_DOC_ID sin tocar código.
let DOC_ID = "8845758582119845"; // se puede cambiar con la variable IG_DOC_ID del Worker;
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
    if (/instagram\.com\/share\/|fb\.watch|facebook\.com\/share\/|l\.facebook\.com/i.test(link)) {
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
  const m = link.match(/\/(?:p|reel|reels|tv)\/([A-Za-z0-9_-]+)/);
  if (!m) throw new Error("No encontré el ID del post en el link.");
  const sc = m[1];

  const media = (await igGraphql(sc)) || (await igEmbed(sc));
  if (!media) throw new Error("Instagram no devolvió el contenido (¿cuenta privada o post borrado?).");
  return media;
}

async function igGraphql(sc) {
  const lsd = "AVqbxe3J_YA";
  const body = new URLSearchParams({
    variables: JSON.stringify({ shortcode: sc, fetch_tagged_user_count: null, hoisted_comment_id: null, hoisted_reply_id: null }),
    doc_id: DOC_ID,
    lsd,
  });
  const r = await fetch("https://www.instagram.com/graphql/query", {
    method: "POST",
    headers: {
      "user-agent": UA_DESKTOP,
      "content-type": "application/x-www-form-urlencoded",
      "x-ig-app-id": IG_APP_ID,
      "x-fb-lsd": lsd,
      "x-asbd-id": "129477",
      "sec-fetch-site": "same-origin",
      referer: `https://www.instagram.com/p/${sc}/`,
    },
    body,
  });
  if (!r.ok) return null;
  const d = await r.json().catch(() => null);
  const p = d?.data?.xdt_shortcode_media;
  if (!p) return null;

  const pick = (n) =>
    n.is_video
      ? { type: "video", url: n.video_url, thumb: n.display_url }
      : { type: "image", url: n.display_resources?.at(-1)?.src || n.display_url, thumb: n.display_url };

  const items = p.edge_sidecar_to_children?.edges?.length
    ? p.edge_sidecar_to_children.edges.map((e) => pick(e.node))
    : [pick(p)];

  return {
    source: "instagram",
    id: sc,
    author: p.owner?.username || "",
    caption: p.edge_media_to_caption?.edges?.[0]?.node?.text || "",
    items: items.filter((i) => i.url),
  };
}

// Respaldo: página embebida (sirve para posts de una sola imagen/video)
async function igEmbed(sc) {
  const r = await fetch(`https://www.instagram.com/p/${sc}/embed/captioned/`, { headers: { "user-agent": UA_MOBILE } });
  if (!r.ok) return null;
  const html = await r.text();
  const unesc = (s) => JSON.parse(`"${s.replace(/\\\\/g, "\\")}"`);
  const v = html.match(/\\?"video_url\\?":\\?"([^"\\]+(?:\\.[^"\\]*)*)/);
  const img = html.match(/class="EmbeddedMediaImage"[^>]*src="([^"]+)"/);
  const items = [];
  if (v) items.push({ type: "video", url: unesc(v[1]), thumb: img ? decode(img[1]) : "" });
  else if (img) items.push({ type: "image", url: decode(img[1]), thumb: decode(img[1]) });
  if (!items.length) return null;
  return { source: "instagram", id: sc, author: "", caption: "", items };
}

async function facebook(link) {
  const r = await fetch(link, {
    headers: { "user-agent": UA_DESKTOP, "accept-language": "es-MX,es;q=0.9,en;q=0.8", accept: "text/html" },
  });
  const html = await r.text();
  const grab = (re) => {
    const m = html.match(re);
    if (!m) return null;
    try { return JSON.parse(`"${m[1]}"`); } catch { return m[1]; }
  };
  const video =
    grab(/"browser_native_hd_url":"([^"]+)"/) ||
    grab(/"playable_url_quality_hd":"([^"]+)"/) ||
    grab(/"browser_native_sd_url":"([^"]+)"/) ||
    grab(/"playable_url":"([^"]+)"/) ||
    grab(/hd_src:"([^"]+)"/) ||
    grab(/sd_src:"([^"]+)"/);
  const ogImg = html.match(/<meta property="og:image" content="([^"]+)"/);
  const thumb = ogImg ? decode(ogImg[1]) : "";

  const items = video ? [{ type: "video", url: video, thumb }] : thumb ? [{ type: "image", url: thumb, thumb }] : [];
  if (!items.length) throw new Error("Facebook no expuso el video (puede requerir sesión o ser privado).");
  return { source: "facebook", id: String(Date.now()), author: "", caption: "", items };
}

const decode = (s) => s.replace(/&amp;/g, "&");



// Proxy de descarga: solo CDN de Meta, para forzar "guardar" en el celular.
const ALLOWED_HOSTS = /(^|\.)(cdninstagram\.com|fbcdn\.net)$/i;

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


