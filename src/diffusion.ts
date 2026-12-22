export type DiffusionProvider = 'openai' | 'fal' | 'custom';
export type DiffusionStylePreset = 'graphite_classic' | 'graphite_soft' | 'charcoal_editorial';

export interface DiffusionConfig {
  provider: DiffusionProvider;
  apiKey: string;
  rememberKey: boolean;
  openaiModel: string;
  openaiBaseUrl: string;
  falModel: string;
  falBaseUrl: string;
  customEndpointUrl: string;
  customToken?: string;
  stylePreset: DiffusionStylePreset;
  strength: number;
}

export const DEFAULT_DIFFUSION_CONFIG: Readonly<DiffusionConfig> = {
  provider: 'openai', apiKey: '', rememberKey: false,
  openaiModel: 'gpt-image-1', openaiBaseUrl: 'https://api.openai.com/v1',
  falModel: 'fal-ai/flux-pro/kontext', falBaseUrl: 'https://fal.run',
  customEndpointUrl: '', customToken: '', stylePreset: 'graphite_classic', strength: 0.65,
};

const styles = {
  graphite_classic: 'Classic graphite pencil, precise fine strokes, delicate cross-hatching and natural tonal transitions.',
  graphite_soft: 'Soft graphite, gently blended with a paper stump, luminous highlights and subtle edges.',
  charcoal_editorial: 'Expressive editorial charcoal and graphite, deep contrasting shadows and crisp highlights.',
};

function promptFor(c: DiffusionConfig) {
  return `Render this photograph as a high-fidelity realistic monochrome pencil portrait on pure white (#FFFFFF) paper.
${styles[c.stylePreset]} Apply the drawing style at ${Math.round(c.strength * 100)}% intensity.
Treat the image as a registered tracing. Preserve identity, expression, pose, proportions and framing STRICTLY.
Keep eyes, nose, lips, face contour, ears, hairline, hair silhouette, neck and shoulders in their exact pixel positions.
Do not crop, shift, rotate, zoom, beautify or recompose. Change only the medium. Preserve the lighting and fine detail.
Leave the entire background blank white. No border, vignette, text, signature, tools or construction lines.`;
}

function destination(c: DiffusionConfig) {
  if (c.provider === 'custom') return { base: c.customEndpointUrl.trim(), model: '' };
  const openai = c.provider === 'openai';
  const base = (openai ? c.openaiBaseUrl : c.falBaseUrl).trim().replace(/\/+$/, '');
  const model = openai ? c.openaiModel.trim() || DEFAULT_DIFFUSION_CONFIG.openaiModel
    : c.falModel.trim().replace(/^\/+/, '') || DEFAULT_DIFFUSION_CONFIG.falModel;
  return { base, model };
}

export function diffusionCacheKey(c: DiffusionConfig) {
  const { base, model } = destination(c);
  return JSON.stringify([c.provider, base, model, c.stylePreset, c.strength]);
}

function httpUrl(value: string) {
  let url: URL;
  try { url = new URL(value); } catch { throw new Error('URL inválida. Indica una dirección HTTP o HTTPS completa.'); }
  if (!/^https?:\/\//i.test(value) || url.username || url.password || url.hash) {
    throw new Error('URL inválida. Indica una dirección HTTP o HTTPS completa y sin credenciales.');
  }
  return url;
}

const preferencesKey = 'loomis.diffusion.preferences';
const secretKey = (provider: DiffusionProvider) => 'loomis.diffusion.key.' + provider;

// Separa las claves por proveedor y destino. Nunca guardar parámetros de URL potencialmente sensibles.
function persistableUrl(value: string) {
  try {
    const url = httpUrl(value);
    return url.search ? '' : value;
  } catch { return ''; }
}

export function loadDiffusionConfig(): DiffusionConfig {
  const c = { ...DEFAULT_DIFFUSION_CONFIG };
  try {
    const saved = JSON.parse(localStorage.getItem(preferencesKey) ?? '{}');
    if (['openai', 'fal', 'custom'].includes(saved.provider)) c.provider = saved.provider;
    if (typeof saved.stylePreset === 'string' && Object.hasOwn(styles, saved.stylePreset)) c.stylePreset = saved.stylePreset;
    if (Number.isFinite(saved.strength)) c.strength = Math.min(0.95, Math.max(0.35, saved.strength));
    for (const k of ['openaiModel', 'falModel', 'openaiBaseUrl', 'falBaseUrl', 'customEndpointUrl'] as const) {
      if (typeof saved[k] === 'string') c[k] = saved[k];
    }
  } catch { /* La navegación privada puede impedir leer preferencias. */ }
  return c;
}

export function loadCredential(c: DiffusionConfig) {
  try {
    const saved = JSON.parse(localStorage.getItem(secretKey(c.provider)) ?? 'null');
    if (saved?.base === destination(c).base && typeof saved.key === 'string') {
      return { key: saved.key, remember: true };
    }
  } catch { /* Usar solo memoria. */ }
  return { key: '', remember: false };
}

export function saveDiffusionConfig(c: DiffusionConfig): boolean {
  const { provider, openaiModel, falModel, stylePreset, strength } = c;
  const key = provider === 'custom' ? c.customToken : c.apiKey;
  const base = destination(c).base;
  try {
    if (c.rememberKey && key && persistableUrl(base)) {
      localStorage.setItem(secretKey(provider), JSON.stringify({ base, key }));
    } else {
      localStorage.removeItem(secretKey(provider));
    }
    localStorage.setItem(preferencesKey, JSON.stringify({
      provider, openaiModel, falModel, stylePreset, strength,
      openaiBaseUrl: persistableUrl(c.openaiBaseUrl), falBaseUrl: persistableUrl(c.falBaseUrl),
      customEndpointUrl: persistableUrl(c.customEndpointUrl),
    }));
    return !(c.rememberKey && key && !persistableUrl(base));
  } catch { return false; }
}

function checkResponse(r: Response) {
  if (r.status === 401 || r.status === 403) throw new Error(`Clave incorrecta o sin permiso (HTTP ${r.status}).`);
  if (r.status === 429) throw new Error('Límite de solicitudes o cuota agotada (HTTP 429).');
  if (!r.ok) throw new Error(`El proveedor devolvió HTTP ${r.status}. Comprueba el modelo y la dirección.`);
}

async function responseImage(response: Response, signal: AbortSignal): Promise<Blob> {
  checkResponse(response);
  if (response.headers.get('content-type')?.startsWith('image/')) return response.blob();
  const raw = (await response.text()).trim();
  const invalid = new Error('La respuesta del proveedor no contiene una imagen válida.');
  let value: unknown;
  try {
    const json = raw.startsWith('{') || raw.startsWith('"') ? JSON.parse(raw) : raw;
    const first = json?.images?.[0] ?? json?.image ?? json?.data?.[0];
    value = typeof json === 'string' ? json : json?.imageBase64 ?? json?.imageUrl ?? json?.url ??
      (typeof first === 'string' ? first : first?.b64_json ?? first?.url ?? first?.base64) ?? json?.base64;
  } catch { throw invalid; }
  if (typeof value !== 'string' || !value) throw invalid;
  if (/^https?:\/\//i.test(value)) {
    // Nunca reenviar la autorización del POST al servidor que aloja el resultado.
    const image = await fetch(httpUrl(value), { signal, credentials: 'omit', referrerPolicy: 'no-referrer' });
    checkResponse(image);
    return image.blob();
  }
  try {
    const prefix = /^data:(image\/[\w.+-]+);base64,/i.exec(value);
    const bytes = atob(value.slice(prefix?.[0].length ?? 0));
    const data = new Uint8Array(bytes.length);
    for (let i = 0; i < bytes.length; i++) data[i] = bytes.charCodeAt(i);
    return new Blob([data], { type: prefix?.[1] ?? 'image/png' });
  } catch { throw invalid; }
}

function pngBlob(photo: HTMLCanvasElement): Promise<Blob> {
  return new Promise((resolve, reject) => photo.toBlob(
    b => b ? resolve(b) : reject(new Error('No se pudo preparar el PNG del encuadre.')), 'image/png'
  ));
}

async function postImage(photo: HTMLCanvasElement, c: DiffusionConfig, signal: AbortSignal) {
  const { base, model } = destination(c);
  const url = httpUrl(base);
  if (c.provider !== 'custom' && url.search) throw new Error('URL base inválida. Elimina los parámetros de consulta.');
  const key = c.apiKey.trim();
  if (c.provider !== 'custom' && !key) throw new Error('Introduce la clave API del proveedor.');
  const prompt = promptFor(c);
  const { width, height } = photo;
  const opts: RequestInit = { method: 'POST', signal, redirect: 'error', credentials: 'omit', referrerPolicy: 'no-referrer' };
  if (c.provider === 'openai') {
    const form = new FormData();
    form.set('model', model);
    form.set('image', await pngBlob(photo), 'portrait.png');
    form.set('prompt', prompt);
    form.set('input_fidelity', 'high');
    const ratio = width / height;
    form.set('size', ratio < Math.sqrt(2 / 3) ? '1024x1536' : ratio > Math.sqrt(1.5) ? '1536x1024' : '1024x1024');
    return fetch(base + '/images/edits', { ...opts, headers: { Authorization: 'Bearer ' + key }, body: form });
  }

  const image = photo.toDataURL('image/png');
  if (!image.startsWith('data:image/png;base64,')) throw new Error('No se pudo preparar la foto.');
  const headers = new Headers({ 'Content-Type': 'application/json' });
  if (c.provider === 'fal') {
    headers.set('Authorization', 'Key ' + key);
    // Kontext pro expone guidance_scale, no un parámetro strength.
    const body = { prompt, image_url: image, guidance_scale: 3.5 + (c.strength - 0.65) * 3, num_images: 1, output_format: 'png' };
    return fetch(base + '/' + model, { ...opts, headers, body: JSON.stringify(body) });
  }
  if (c.customToken?.trim()) headers.set('Authorization', 'Bearer ' + c.customToken.trim());
  const body = { imageBase64: image.split(',')[1], width, height, prompt, strength: c.strength, style: c.stylePreset };
  return fetch(url, { ...opts, headers, body: JSON.stringify(body) });
}

export async function requestDiffusion(photo: HTMLCanvasElement, c: DiffusionConfig, cancel: AbortSignal) {
  const controller = new AbortController();
  const abort = () => controller.abort();
  cancel.addEventListener('abort', abort);
  const timer = setTimeout(abort, 90_000);
  try {
    if (cancel.aborted) throw new Error('Generación cancelada.');
    const response = await postImage(photo, c, controller.signal);
    return await responseImage(response, controller.signal);
  } catch (e) {
    if (cancel.aborted) throw new Error('Generación cancelada.');
    if (controller.signal.aborted) throw new Error('Tiempo de espera agotado (90 s). Comprueba el proveedor antes de reintentar.');
    if (e instanceof TypeError) throw new Error('Error de red o CORS. Comprueba la conexión, Tailscale y HTTPS, o usa un proxy con CORS.');
    throw e;
  } finally {
    clearTimeout(timer);
    cancel.removeEventListener('abort', abort);
  }
}
