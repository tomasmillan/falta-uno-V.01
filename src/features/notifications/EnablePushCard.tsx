import { useEffect, useState } from 'react'
import { disablePush, enablePush, getPushState, type PushState } from './push'

/** Lets the user turn phone notifications on or off for this device, with per-case guidance. */
export default function EnablePushCard({ compact = false }: { compact?: boolean }) {
  const [state, setState] = useState<PushState | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    getPushState().then(setState).catch(() => setState('unsupported'))
  }, [])

  const toggle = async (on: boolean) => {
    setBusy(true)
    setError(null)
    try {
      setState(on ? await enablePush() : await disablePush())
    } catch {
      setError('No pudimos activar las notificaciones. Probá de nuevo en un rato.')
    } finally {
      setBusy(false)
    }
  }

  if (state === null || state === 'not-configured') return null
  // In compact mode (notifications page) only show it when there's something to do.
  if (compact && (state === 'on' || state === 'unsupported')) return null

  return (
    <section className="card stack-tight push-card">
      <strong>Notificaciones en el celular</strong>
      {state === 'on' && (
        <>
          <span className="muted">Activadas en este dispositivo. Te avisamos cuando te inviten o se complete tu partido.</span>
          <button type="button" className="link-button" disabled={busy} onClick={() => toggle(false)}>Desactivar en este dispositivo</button>
        </>
      )}
      {state === 'off' && (
        <>
          <span className="muted">Enterate al instante cuando te inviten, cuando estén los cuatro o si cambia tu partido.</span>
          <button type="button" className="btn btn-primary" disabled={busy} onClick={() => toggle(true)}>
            {busy ? 'Activando…' : 'Activar notificaciones'}
          </button>
        </>
      )}
      {state === 'ios-install' && (
        <span className="muted">
          En iPhone, primero instalá la app: en Safari tocá <strong>Compartir</strong> → <strong>Agregar a inicio</strong>. Después abrila desde
          el ícono y activá las notificaciones acá.
        </span>
      )}
      {state === 'denied' && (
        <span className="muted">
          Bloqueaste las notificaciones para Falta Uno. Para activarlas, entrá a la configuración del teléfono o del navegador, buscá Falta Uno
          y permití las notificaciones.
        </span>
      )}
      {state === 'unsupported' && <span className="muted">Este navegador no permite notificaciones. Probá desde Chrome o instalando la app.</span>}
      {error && <span className="error" role="alert">{error}</span>}
    </section>
  )
}
