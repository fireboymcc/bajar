# Bajar

Descarga reels, posts y carruseles de Instagram (y videos de Facebook) directo al carrete. Sin anuncios.

- **App:** GitHub Pages (esta carpeta).
- **Extractor:** Cloudflare Worker (`worker/worker.js`), gratis hasta 100,000 usos al día.

## Activar el Worker (una sola vez, ~3 min)
1. Entra a https://dash.cloudflare.com y crea una cuenta gratis si no tienes.
2. Ve a **Workers & Pages → Create → Create Worker**, nómbralo `bajar` y toca **Deploy**.
3. Toca **Edit code**, borra todo, pega el contenido de `worker/worker.js` y toca **Deploy**.
4. Copia la URL (`https://bajar.TU-USUARIO.workers.dev`).
5. Abre la app en el iPhone, pega un link y, cuando te pida el servidor, pega esa URL. Se queda guardada.
   Si prefieres, ponla en `config.js` y ya no te la pide.

## Instalar en iPhone
En Safari abre la URL de Pages → Compartir → **Agregar a inicio**.

## Guardar
Pegar → **Guardar en Fotos** → en la hoja de compartir, **Guardar video** (o **Guardar N elementos**).

## Si deja de funcionar
Instagram cambia su API interna cada tanto. En Cloudflare: Worker → Settings → Variables → agrega `IG_DOC_ID` con el doc_id vigente de `xdt_shortcode_media` (yt-dlp e instaloader lo publican cuando cambia).
