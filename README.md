# Bajar

Descarga reels, posts y carruseles de Instagram (y videos de Facebook) directo al carrete. Sin anuncios.

- **App:** GitHub Pages (esta carpeta).
- **Extractor:** Cloudflare Worker (`worker/worker.js`), gratis hasta 100,000 usos al día.

## Servidor
Worker activo en `https://bajar.fireboymcc.workers.dev` (ya configurado en `config.js`).
Para actualizarlo: Cloudflare → Workers & Pages → bajar → Edit code → pega `worker/worker.js` → Deploy.

## Instalar en iPhone
En Safari abre la URL de Pages → Compartir → **Agregar a inicio**.

## Guardar
Pegar → **Guardar en Fotos** → en la hoja de compartir, **Guardar video** (o **Guardar N elementos**).

## Si deja de funcionar
El Worker lee la página embebida pública del post (trae carruseles completos sin sesión). Si Instagram la cambia, la respuesta de error incluye entre corchetes qué intentó (`embed:200:...`) para saber dónde falló.
