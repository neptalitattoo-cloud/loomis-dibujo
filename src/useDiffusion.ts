import { useCallback, useEffect, useRef, useState } from 'react';
import {
  diffusionCacheKey, loadCredential, loadDiffusionConfig, requestDiffusion, saveDiffusionConfig,
  type DiffusionConfig, type DiffusionProvider,
} from './diffusion';
import { decodePlate, type DiffusionPlate } from './diffusionRender';

const plates = new WeakMap<HTMLCanvasElement, Map<string, DiffusionPlate>>();

function withCredential(config: DiffusionConfig, credential = loadCredential(config)): DiffusionConfig {
  const custom = config.provider === 'custom';
  return {
    ...config, rememberKey: credential.remember,
    apiKey: custom ? '' : credential.key, customToken: custom ? credential.key : '',
  };
}

export function useDiffusion(photo: HTMLCanvasElement | null) {
  const [config, setConfig] = useState(() => withCredential(loadDiffusionConfig()));
  const credentials = useRef(new Map<DiffusionProvider, ReturnType<typeof loadCredential>>());
  const [storageFailed, setStorageFailed] = useState(false);
  const [message, setMessage] = useState('');
  const [running, setRunning] = useState(false);
  const current = useRef<AbortController | null>(null);
  const key = diffusionCacheKey(config);
  const plate = photo ? plates.get(photo)?.get(key) ?? null : null;

  function update(patch: Partial<DiffusionConfig>) {
    if (current.current) return;
    let next = { ...config, ...patch };
    if (next.provider !== config.provider) {
      credentials.current.set(config.provider, {
        key: config.apiKey || config.customToken || '', remember: config.rememberKey,
      });
      next = withCredential(next, credentials.current.get(next.provider));
      credentials.current.delete(next.provider);
    } else if (next.openaiBaseUrl !== config.openaiBaseUrl || next.falBaseUrl !== config.falBaseUrl ||
      next.customEndpointUrl !== config.customEndpointUrl) {
      next = withCredential(next, { key: '', remember: false });
    }
    setStorageFailed(!saveDiffusionConfig(next));
    setConfig(next);
    setMessage('');
  }

  const cancel = useCallback((reset = false) => {
    current.current?.abort();
    current.current = null;
    setRunning(false);
    setMessage(reset ? '' : 'Generación cancelada.');
  }, []);

  useEffect(() => () => { current.current?.abort(); }, []);

  async function generate() {
    if (!photo || current.current || plate) return;
    const job = new AbortController();
    current.current = job;
    setRunning(true);
    setMessage('');
    try {
      const blob = await requestDiffusion(photo, config, job.signal);
      if (job.signal.aborted) return;
      const result = await decodePlate(blob, photo.width, photo.height);
      if (job.signal.aborted) return;
      const cache = plates.get(photo) ?? new Map<string, DiffusionPlate>();
      cache.set(key, result);
      plates.set(photo, cache);
    } catch (e) {
      if (!job.signal.aborted) setMessage(e instanceof Error ? e.message : 'Error al generar la lámina.');
    } finally {
      if (current.current === job) {
        current.current = null;
        setRunning(false);
      }
    }
  }

  return { config, update, message, storageFailed, plate, running, generate, cancel };
}
