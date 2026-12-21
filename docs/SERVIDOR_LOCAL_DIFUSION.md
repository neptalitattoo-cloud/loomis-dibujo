# Difusión IA desde el iPad con un MacBook Air

El iPad envía el **encuadre confirmado** cuando pulsas «Generar con difusión IA». Con «Endpoint propio / Local» puedes procesarlo en el Mac. La detección, la máscara, los ajustes de lápiz y la exportación siguen en el navegador. Los otros dos recorridos funcionan sin conexión una vez descargados sus modelos.

## Contrato de /sketch

La app hace un `POST` con `Content-Type: application/json`. Si escribes un token, incluye `Authorization: Bearer <token>`. El cuerpo tiene estos seis campos. El ejemplo abrevia la foto y el texto.

```json
{
  "imageBase64": "iVBORw0KGgo…",
  "width": 1120,
  "height": 1400,
  "prompt": "Render this photograph as a high-fidelity realistic monochrome pencil portrait…",
  "strength": 0.65,
  "style": "graphite_classic"
}
```

- `imageBase64` contiene un PNG en base64 crudo, sin prefijo. Las dimensiones son las del recorte en píxeles.
- `prompt` está en inglés e incluye el estilo elegido. `strength` varía de 0.35 a 0.95. Los estilos son `graphite_classic`, `graphite_soft` y `charcoal_editorial`.
- Devuelve HTTP 200 con una imagen directa (`image/png`, `image/jpeg` o `image/webp`) o una de las siguientes respuestas JSON.

```json
{"imageBase64":"iVBORw0KGgo…"}
```
```json
{"imageBase64":"data:image/png;base64,iVBORw0KGgo…"}
```
```json
{"imageUrl":"https://macbook-air.example.ts.net/resultado.png"}
```

También se admite `url` en lugar de `imageUrl`. Si devuelves una URL, el navegador debe poder leerla mediante GET y CORS sin recibir tu token. Para mantener los datos en el Mac, responde directamente con la imagen o el base64.

Conserva el encuadre y la proporción. La app centra la imagen y recorta el exceso al tamaño del lienzo. Un modelo generativo puede mover rasgos aunque el texto pida conservarlos. Prueba con menor fuerza si cambia el parecido.

## 1. Arranca el adaptador en macOS

Necesitas Python 3 y, para generar dibujos, un motor local. Este ejemplo consume la [API de AUTOMATIC1111](https://github.com/AUTOMATIC1111/stable-diffusion-webui/wiki/API) con un modelo de imagen a imagen ya instalado. Arranca el motor con `--api` y comprueba en `http://127.0.0.1:7860/docs` que existe `/sdapi/v1/img2img`. Mantén el motor en la interfaz local. Para probar primero la conexión sin motor, usa `ECO=1`. En ese caso verás la propia foto en gris con la máscara.

Guarda este archivo como `servidor.py`. Solo usa la biblioteca estándar.

```python
import base64
import hmac
import json
import os
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.request import Request, urlopen

ORIGIN = os.environ["APP_ORIGIN"]
TOKEN = os.environ["SKETCH_TOKEN"]
if not TOKEN:
    raise SystemExit("Falta SKETCH_TOKEN")

def generar(body):
    if os.getenv("ECO") == "1":
        return body["imageBase64"]
    w, h = body["width"], body["height"]
    scale = min(1, 768 / max(w, h))
    params = {
        "init_images": [body["imageBase64"]],
        "prompt": body["prompt"],
        "denoising_strength": body["strength"],
        "width": max(64, round(w * scale / 8) * 8),
        "height": max(64, round(h * scale / 8) * 8),
        "steps": 16, "batch_size": 1, "save_images": False
    }
    req = Request("http://127.0.0.1:7860/sdapi/v1/img2img",
                  data=json.dumps(params).encode(),
                  headers={"Content-Type": "application/json"})
    with urlopen(req, timeout=85) as result:
        return json.load(result)["images"][0]

class Sketch(BaseHTTPRequestHandler):
    def reply(self, status, data=b""):
        self.send_response(status)
        self.send_header("Access-Control-Allow-Origin", ORIGIN)
        self.send_header("Access-Control-Allow-Methods", "POST, OPTIONS")
        self.send_header("Access-Control-Allow-Headers", "Authorization, Content-Type")
        self.send_header("Cache-Control", "no-store")
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        if data:
            self.wfile.write(data)

    def do_OPTIONS(self):
        self.reply(204)

    def do_POST(self):
        if self.path != "/sketch":
            return self.reply(404)
        if self.headers.get("Origin", ORIGIN) != ORIGIN:
            return self.reply(403)
        if not hmac.compare_digest(self.headers.get("Authorization", ""), "Bearer " + TOKEN):
            return self.reply(401)
        try:
            n = int(self.headers.get("Content-Length", "0"))
            if not 0 < n <= 40 * 1024 * 1024:
                return self.reply(413)
            body = json.loads(self.rfile.read(n))
            if not base64.b64decode(body["imageBase64"], validate=True).startswith(b"\x89PNG\r\n\x1a\n"):
                return self.reply(400)
            if not (0.35 <= body["strength"] <= 0.95 and 0 < body["width"] <= 2400
                    and 0 < body["height"] <= 2400):
                return self.reply(400)
        except (ValueError, KeyError, TypeError):
            return self.reply(400)
        try:
            image = generar(body)
        except (OSError, ValueError, KeyError, IndexError, TypeError):
            return self.reply(502)
        self.reply(200, json.dumps({"imageBase64": image}).encode())

ThreadingHTTPServer(("127.0.0.1", 8787), Sketch).serve_forever()
```

En Terminal, ajusta el origen a la dirección de la app **sin ruta ni barra final**. El ejemplo usa GitHub Pages. Genera un token y cópialo al portapapeles del Mac.

```bash
export APP_ORIGIN=https://neptalitattoo-cloud.github.io
export SKETCH_TOKEN="$(python3 -c 'import secrets; print(secrets.token_urlsafe(32))')"
printf '%s' "$SKETCH_TOKEN" | pbcopy
ECO=1 python3 servidor.py
```

Para generar de verdad, detén la prueba con Ctrl+C y ejecuta `python3 servidor.py` en esa misma terminal. Para usar otro motor, adapta únicamente `generar` al flujo de ComfyUI o Draw Things que tengas instalado.

## 2. Usa HTTPS dentro de Tailscale

1. Conecta el Mac y el iPad a la misma red de Tailscale. Restringe el acceso al Mac a tus dispositivos. Comprueba que tienes instalada la CLI y habilitados los certificados HTTPS.
2. En otra terminal del Mac ejecuta `tailscale serve 8787`. Acepta la configuración HTTPS si se solicita. [Tailscale Serve](https://tailscale.com/kb/1312/serve) publica el servicio en tu red privada. Evita Funnel, que lo expondría a Internet.
3. Copia la URL **HTTPS que imprime Serve** y añade `/sketch`. Por ejemplo, `https://macbook-air.tailf92b82.ts.net/sketch`. El puerto 8787 es interno. Solo añádelo a la URL si también configuraste HTTPS en ese puerto externo.
4. Abre la app en Safari del iPad, carga una foto y elige «Difusión IA» → «Endpoint propio / Local». Escribe primero la URL y luego el token. Cambiar la dirección borra la clave del proveedor por seguridad. Pulsa «Generar con difusión IA».
5. Tras la prueba de eco, reinicia el adaptador sin `ECO=1` y cambia la fuerza o recarga la foto para evitar reutilizar la lámina de prueba en memoria. Para detener el servicio, usa Ctrl+C en ambas terminales.

## Si Safari no conecta

- Una app HTTPS puede bloquear una petición HTTP. Usa el nombre completo de Serve con certificado válido. En el iPad, `localhost` apunta al propio iPad.
- Permite acceso a la red local si Safari lo solicita. Comprueba Tailscale, las reglas de acceso y que el Mac siga despierto.
- La petición previa `OPTIONS` debe admitir el origen exacto de la app, `POST`, `Content-Type` y `Authorization`. Incluye los encabezados CORS también en las respuestas de error.
- El navegador deja de esperar a los 90 segundos. Si el Mac tarda más, reduce los pasos o el lado máximo en el adaptador. Cancelar interrumpe la espera en el navegador. El motor puede seguir trabajando.
- El token es opcional en el protocolo y obligatorio en este ejemplo. Si activas «Recordar clave en este dispositivo», se guarda sin cifrar en el navegador. Usa «Borrar clave» al terminar en un dispositivo compartido.
