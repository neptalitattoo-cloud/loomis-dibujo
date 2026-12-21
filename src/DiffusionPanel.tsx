import type { DiffusionProvider, DiffusionStylePreset } from './diffusion';
import type { useDiffusion } from './useDiffusion';

interface PanelProps {
  diffusion: ReturnType<typeof useDiffusion>;
  disabled: boolean;
}

export function DiffusionPanel({ diffusion, disabled }: PanelProps) {
  const { config: c, update, message, storageFailed, running, plate, generate, cancel } = diffusion;
  const custom = c.provider === 'custom';
  const openai = c.provider === 'openai';
  const secret = custom ? c.customToken : c.apiKey;
  const url = custom ? c.customEndpointUrl : openai ? c.openaiBaseUrl : c.falBaseUrl;
  return (
    <div className="diffusion">
      <p className="tip">Solo al generar se envía la foto recortada al proveedor elegido. Puede consumir créditos.
        Construcción Loomis y Retrato guiado funcionan 100 % sin conexión.</p>
      <fieldset disabled={running}>
        <label>Proveedor
          <select data-testid="diffusion-provider" value={c.provider}
            onChange={e => update({ provider: e.target.value as DiffusionProvider })}>
            <option value="openai">OpenAI</option>
            <option value="fal">fal.ai</option>
            <option value="custom">Endpoint propio / Local</option>
          </select>
        </label>
        {!custom && <label>Modelo
          <input data-testid="diffusion-model" value={openai ? c.openaiModel : c.falModel} spellCheck={false}
            onChange={e => update(openai ? { openaiModel: e.target.value } : { falModel: e.target.value })} />
        </label>}
        <label>{custom ? 'URL del endpoint' : 'URL base'}
          <input type="url" data-testid="diffusion-url" value={url} spellCheck={false} autoCapitalize="none"
            placeholder={custom ? 'https://macbook-air.tailf92b82.ts.net:8787/sketch' : 'https://…'}
            onChange={e => update(custom ? { customEndpointUrl: e.target.value } :
              openai ? { openaiBaseUrl: e.target.value } : { falBaseUrl: e.target.value })} />
        </label>
        <label>{custom ? 'Token (opcional)' : 'Clave API'}
          <input type="password" autoComplete="off" data-testid="diffusion-key" value={secret}
            onChange={e => update(custom ? { customToken: e.target.value } : { apiKey: e.target.value })} />
        </label>
        <label className="check"><input type="checkbox" checked={c.rememberKey}
          onChange={e => update({ rememberKey: e.target.checked })} /> Recordar clave en este dispositivo</label>
        {c.rememberKey && <p className="hint">Se guarda sin cifrar en este navegador. Úsalo solo en un dispositivo privado.</p>}
        {secret && <button className="btn ghost-sm" onClick={() => update({ apiKey: '', customToken: '', rememberKey: false })}>
          Borrar clave
        </button>}
        {storageFailed && <p role="alert">No se pudo actualizar el almacenamiento. Comprueba los datos del sitio en el navegador.</p>}
        <label>Estilo
          <select data-testid="diffusion-style" value={c.stylePreset}
            onChange={e => update({ stylePreset: e.target.value as DiffusionStylePreset })}>
            <option value="graphite_classic">Lápiz grafito clásico</option>
            <option value="graphite_soft">Esfumino suave</option>
            <option value="charcoal_editorial">Carbón/grafito contrastado</option>
          </select>
        </label>
        <label className="slider">
          <span className="slider-head">Fuerza del estilo <b>{Math.round(c.strength * 100)} %</b></span>
          <input type="range" min="0.35" max="0.95" step="0.05" value={c.strength} data-testid="diffusion-strength"
            onChange={e => update({ strength: Number(e.target.value) })} />
        </label>
      </fieldset>
      {message && <p role="status" className="tip" data-testid="diffusion-message">{message}</p>}
      {running ? (
        <button className="btn big" data-testid="diffusion-cancel" onClick={() => cancel()}>Cancelar</button>
      ) : plate ? (
        <p className="tip" role="status" data-testid="diffusion-ready">Lámina lista. Explora los pasos 6–9 y ajusta el lápiz sin gastar más créditos.</p>
      ) : (
        <button className="btn primary big" data-testid="diffusion-generate" disabled={disabled} onClick={generate}>
          Generar con difusión IA
        </button>
      )}
    </div>
  );
}
