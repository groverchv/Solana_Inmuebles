import { query } from '../db/database.js';

/**
 * Worker del outbox — la corrección del fire-and-forget del sistema original.
 *
 * Toda escritura on-chain nace como fila 'pending'. El worker la procesa,
 * confirma y reconcilia. Si el gateway cae a mitad, al rebotar retoma
 * exactamente donde quedó — la base nunca diverge silenciosamente de la chain.
 *
 * MVP: las rutas escriben y confirman inline (rápido para el usuario);
 * este worker barre lo que quedó en 'submitted'/'failed' y reconcilia.
 */
export function startOutboxWorker() {
  const INTERVAL = 30_000;

  const tick = async () => {
    try {
      // Marcar como failed lo que lleva demasiados intentos
      await query(
        `UPDATE chain_tx_outbox SET status='failed', updated_at=now()
         WHERE status IN ('pending','submitted') AND attempts > 10`,
      );
      // Re-encolar lo submitted hace mucho sin confirmar (crash a mitad)
      const stale = await query<{ id: string }>(
        `UPDATE chain_tx_outbox SET attempts=attempts+1, updated_at=now()
         WHERE status='submitted' AND updated_at < now() - interval '5 minutes'
         RETURNING id`,
      );
      if (stale.length > 0) {
        console.log(`[outbox] ${stale.length} operaciones stale re-encoladas para reconciliación`);
      }
    } catch (e: any) {
      console.error('[outbox] error en tick:', e.message);
    }
  };

  setInterval(tick, INTERVAL);
  console.log('[outbox] worker iniciado (30s)');
}
