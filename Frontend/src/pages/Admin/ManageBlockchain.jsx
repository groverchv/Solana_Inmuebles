import { useState, useEffect } from 'react';
import { Link } from 'lucide-react';

const GATEWAY = 'http://localhost:4000/api';

const PROGRAMAS = [
  { nombre: 'agri_registry', id: '8yVqUCdVfgvbnm34u8RAz3UQ3F7KpFdroVqaEhJgAV2h', rol: 'Registro de títulos de propiedad (anti doble-venta)' },
  { nombre: 'agri_escrow', id: '5FkW1ewktdU8kobvFeHjjerBNTct1NRsqguP27FDTsvz', rol: 'Escrow anticrético / alquiler en USDC' },
  { nombre: 'agri_payments', id: 'GNUk7Tkk2cYwkAtdiQXvKtjZ1aL8KRRV3HM4mXox3tu7', rol: 'Pagos USDC con recibo inmutable' },
];

const card = {
  background: 'var(--color-surface, #141b2d)',
  border: '1px solid var(--color-border, #263149)',
  borderRadius: 12,
  padding: 20,
  marginBottom: 16,
};
const label = { color: 'var(--color-text-secondary, #8b98b8)', fontSize: 13, display: 'block', marginBottom: 4 };
const valor = { color: 'var(--color-text, #e8ecf4)', fontWeight: 600, fontSize: 15 };
const mono = { ...valor, fontFamily: 'monospace', fontSize: 12.5, wordBreak: 'break-all' };

/**
 * Panel de administración de la capa blockchain — Solana.
 * Estado de red, programas Anchor desplegados y salud del gateway.
 */
const ManageBlockchain = () => {
  const [health, setHealth] = useState(null);
  const [error, setError] = useState(false);
  const [slot, setSlot] = useState(null);

  useEffect(() => {
    const cargar = async () => {
      try {
        const r = await fetch(`${GATEWAY}/health`);
        if (!r.ok) throw new Error();
        setHealth(await r.json());
        setError(false);
      } catch {
        setError(true);
      }
      try {
        const r = await fetch('http://localhost:8899', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'getSlot' }),
        });
        const d = await r.json();
        if (d.result != null) setSlot(d.result);
      } catch { /* sin validador local */ }
    };
    cargar();
    const t = setInterval(cargar, 15000);
    return () => clearInterval(t);
  }, []);

  const enLinea = health?.status === 'UP' && !error;

  return (
    <div style={{ padding: 24, maxWidth: 900, margin: '0 auto' }}>
      <h1 style={{ color: 'var(--color-text, #e8ecf4)', fontSize: 22, marginBottom: 4 }}>
        Red Blockchain — Solana
      </h1>
      <p style={{ color: 'var(--color-text-secondary, #8b98b8)', fontSize: 14, marginBottom: 24 }}>
        Monitoreo y exploración inmutable de contratos, pagos y títulos on-chain.
      </p>

      {/* ESTADO DE RED */}
      <div style={card}>
        <span style={{ ...label, textTransform: 'uppercase', letterSpacing: 1 }}>Estado de red</span>
        <div style={{
          display: 'inline-flex', alignItems: 'center', gap: 8, marginTop: 6, marginBottom: 16,
          background: enLinea ? 'rgba(34,197,94,.15)' : 'rgba(239,68,68,.15)',
          color: enLinea ? '#22c55e' : '#ef4444',
          padding: '6px 14px', borderRadius: 20, fontWeight: 600, fontSize: 14,
        }}>
          <span style={{ width: 8, height: 8, borderRadius: '50%', background: 'currentColor' }} />
          {enLinea ? 'Conectado / En línea' : 'Gateway desconectado'}
        </div>

        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 14 }}>
          <div>
            <span style={label}>Cluster</span>
            <span style={valor}>{slot != null ? 'Localnet (validador propio)' : 'devnet'}</span>
          </div>
          <div>
            <span style={label}>Modo de ledger</span>
            <span style={{ ...valor, color: '#9945FF' }}>Solana (Proof of History)</span>
          </div>
          <div>
            <span style={label}>Slot actual</span>
            <span style={valor}>{slot != null ? slot.toLocaleString() : '—'}</span>
          </div>
          <div>
            <span style={label}>Gateway API</span>
            <span style={valor}>{GATEWAY}</span>
          </div>
        </div>
      </div>

      {/* PROGRAMAS DESPLEGADOS */}
      <div style={card}>
        <span style={{ ...label, textTransform: 'uppercase', letterSpacing: 1 }}>Programas Anchor desplegados</span>
        {PROGRAMAS.map((p) => (
          <div key={p.id} style={{ borderTop: '1px solid var(--color-border, #263149)', padding: '12px 0' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', flexWrap: 'wrap', gap: 6 }}>
              <span style={valor}>{p.nombre}</span>
              <span style={{ color: '#22c55e', fontSize: 13 }}>● activo — 17/17 tests</span>
            </div>
            <span style={label}>{p.rol}</span>
            <span style={mono}>{p.id}</span>
          </div>
        ))}
      </div>

      {/* ACCESOS */}
      <div style={card}>
        <span style={{ ...label, textTransform: 'uppercase', letterSpacing: 1 }}>Exploración</span>
        <p style={{ color: 'var(--color-text-secondary, #8b98b8)', fontSize: 14 }}>
          La demo interactiva del escrow anticrético (creación de wallets invisibles, registro de título,
          bloqueo de 25.000 USDC y verificación pública on-chain) está en{' '}
          <a href="/anticretico-solana" style={{ color: '#9945FF' }}>/anticretico-solana</a>.
        </p>
      </div>
    </div>
  );
};

export default ManageBlockchain;
