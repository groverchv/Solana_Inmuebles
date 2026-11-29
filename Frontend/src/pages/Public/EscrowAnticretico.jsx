import { useState, useEffect } from 'react';
import { ShieldCheck, Home, FileText, Search, ExternalLink, CheckCircle, AlertTriangle, Loader, Wallet, Landmark, Zap } from 'lucide-react';
import solanaService from '../../services/solanaService';

const DEMO_CONTRATO_ID = '00000000-0000-4000-8000-000000000001';

/**
 * Demo interactiva del escrow de anticrético en Solana.
 * Flujo: wallets embebidas → registro de título on-chain → escrow USDC → verificación pública.
 */
const EscrowAnticretico = () => {
  const [stats, setStats] = useState(null);
  const [monto, setMonto] = useState(25000);
  const [fechaFin, setFechaFin] = useState('2026-12-01');
  const [inmuebleId, setInmuebleId] = useState('LOTE-SCZ-001');
  const [docTexto, setDocTexto] = useState('Titulo de propiedad Lote 15 Manzano 8 UV-42 Santa Cruz');
  const [pasos, setPasos] = useState({ usuarios: false, inmueble: false, escrow: false });
  const [loading, setLoading] = useState('');
  const [resultados, setResultados] = useState({});
  const [errores, setErrores] = useState({});
  const [pdaConsulta, setPdaConsulta] = useState('');
  const [historial, setHistorial] = useState(null);
  const [cotizacion, setCotizacion] = useState(null);
  const [montoBob, setMontoBob] = useState(173000);

  useEffect(() => {
    solanaService.stats().then(setStats).catch(() => setStats(null));
  }, []);

  const correr = async (key, fn) => {
    setLoading(key);
    setErrores((e) => ({ ...e, [key]: null }));
    try {
      const r = await fn();
      setResultados((res) => ({ ...res, [key]: r }));
      return r;
    } catch (e) {
      const msg = e.response?.data?.error || e.message;
      setErrores((er) => ({ ...er, [key]: msg }));
      return null;
    } finally {
      setLoading('');
    }
  };

  const crearUsuarios = () => correr('usuarios', async () => {
    const inq = await solanaService.crearWallet({ email: 'inquilino@demo.bo', fullName: 'Inquilino Demo', role: 'inquilino' });
    const prop = await solanaService.crearWallet({ email: 'propietario@demo.bo', fullName: 'Propietario Demo', role: 'propietario' });
    setPasos((p) => ({ ...p, usuarios: true }));
    return { inq, prop };
  });

  const registrarInmueble = () => correr('inmueble', async () => {
    const r = await solanaService.registrarInmueble({
      inmuebleId,
      titulo: 'Lote demo',
      propietarioId: 'demo-owner',
      direccion: 'Santa Cruz de la Sierra',
      hashTituloPropiedad: docTexto,
    });
    setPasos((p) => ({ ...p, inmueble: true }));
    setPdaConsulta(r.propertyPda);
    return r;
  });

  const crearEscrow = () => correr('escrow', async () => {
    const r = await solanaService.crearEscrow({
      contratoId: DEMO_CONTRATO_ID,
      tipo: 'anticretico',
      montoUsdc: Number(monto),
      fechaFin,
    });
    setPasos((p) => ({ ...p, escrow: true }));
    setPdaConsulta(r.escrowPda);
    return r;
  });

  const verHistorial = () => correr('historial', async () => {
    const r = await solanaService.historial(pdaConsulta.trim());
    setHistorial(r);
    return r;
  });

  const cotizar = () => correr('ramp', async () => {
    const r = await solanaService.cotizarRamp({ userId: 'demo', montoBob: Number(montoBob) });
    setCotizacion(r);
    return r;
  });

  const card = { background: 'var(--color-bg-secondary, #161b22)', border: '1px solid var(--color-border, #30363d)', borderRadius: '12px', padding: 'clamp(14px, 3vw, 22px)', marginBottom: '18px' };
  const btn = { background: 'linear-gradient(135deg, #9945FF, #14F195)', color: '#fff', fontWeight: 700, border: 'none', padding: '10px 18px', borderRadius: '8px', cursor: 'pointer', fontSize: '0.9rem', display: 'inline-flex', alignItems: 'center', gap: '8px' };
  const input = { width: '100%', padding: '10px', background: 'var(--color-bg, #0d1117)', border: '1px solid var(--color-border, #30363d)', borderRadius: '8px', color: 'var(--color-text)', fontSize: '0.95rem', boxSizing: 'border-box' };
  const label = { display: 'block', fontSize: '0.82rem', color: 'var(--color-text-secondary)', marginBottom: '4px', marginTop: '12px' };

  const Resultado = ({ paso }) => {
    const err = errores[paso];
    const r = resultados[paso];
    if (err) return <div style={{ marginTop: '12px', padding: '10px', borderRadius: '8px', background: 'rgba(239,68,68,0.1)', border: '1px solid #ef4444', fontSize: '0.85rem', color: '#f87171' }}><AlertTriangle size={14} style={{ verticalAlign: '-2px' }} /> {err}</div>;
    if (!r) return null;
    return (
      <div style={{ marginTop: '12px', padding: '10px', borderRadius: '8px', background: 'rgba(20,241,149,0.08)', border: '1px solid #14F195', fontSize: '0.82rem', color: 'var(--color-text)', wordBreak: 'break-all' }}>
        {paso === 'usuarios' && (<>
          <div><CheckCircle size={14} color="#14F195" style={{ verticalAlign: '-2px' }} /> Inquilino: <code>{r.inq.wallet}</code></div>
          <div style={{ marginTop: '4px' }}>Propietario: <code>{r.prop.wallet}</code></div>
        </>)}
        {paso === 'inmueble' && (<>
          <div><CheckCircle size={14} color="#14F195" style={{ verticalAlign: '-2px' }} /> PDA: <code>{r.propertyPda}</code></div>
          <a href={r.explorer} target="_blank" rel="noreferrer" style={{ color: '#14F195', display: 'inline-flex', alignItems: 'center', gap: '4px', marginTop: '6px' }}>Ver en Solscan <ExternalLink size={12} /></a>
        </>)}
        {paso === 'escrow' && (<>
          <div><CheckCircle size={14} color="#14F195" style={{ verticalAlign: '-2px' }} /> Escrow PDA: <code>{r.escrowPda}</code></div>
          <div style={{ marginTop: '4px' }}>Vault: <code>{r.vault}</code></div>
          <a href={r.explorer} target="_blank" rel="noreferrer" style={{ color: '#14F195', display: 'inline-flex', alignItems: 'center', gap: '4px', marginTop: '6px' }}>Ver transacción en Solscan <ExternalLink size={12} /></a>
        </>)}
        {paso === 'historial' && historial && (<>
          <div><strong>{historial.total} transacciones</strong> — auditoría pública total</div>
          {historial.historial?.slice(0, 6).map((h) => (
            <div key={h.signature} style={{ marginTop: '4px' }}>
              <a href={h.explorer} target="_blank" rel="noreferrer" style={{ color: '#14F195' }}><code>{h.signature.slice(0, 28)}…</code></a> {h.tiempo?.slice(0, 16).replace('T', ' ')}
            </div>
          ))}
        </>)}
        {paso === 'ramp' && cotizacion && (<>
          <div><strong>{cotizacion.usdcEstimado?.toFixed(2) ?? '?'} USDC</strong> estimados por {cotizacion.montoBob} BOB (fees {cotizacion.feesEstimados})</div>
          {cotizacion.nota && <div style={{ marginTop: '4px', color: 'var(--color-text-secondary)' }}>{cotizacion.nota}</div>}
        </>)}
      </div>
    );
  };

  const PasoBtn = ({ paso, onClick, children }) => (
    <button style={{ ...btn, opacity: loading && loading !== paso ? 0.5 : 1 }} onClick={onClick} disabled={!!loading}>
      {loading === paso ? <Loader size={15} /> : children}
    </button>
  );

  return (
    <div style={{ maxWidth: '860px', margin: '0 auto', padding: 'clamp(12px, 4vw, 28px)' }}>
      <h1 style={{ fontSize: 'clamp(1.3rem, 4vw, 1.8rem)', fontWeight: 800, margin: '0 0 6px', background: 'linear-gradient(90deg, #9945FF, #14F195)', WebkitBackgroundClip: 'text', backgroundClip: 'text', color: 'transparent' }}>
        Anticrético sin confianza — Solana
      </h1>
      <p style={{ color: 'var(--color-text-secondary)', fontSize: '0.9rem', margin: '0 0 18px' }}>
        El escrow bloquea los USDC en un programa, no en la palabra del propietario. La devolución es automática y verificable por cualquiera.
        {stats && <span style={{ marginLeft: '8px', color: '#14F195' }}>● red {stats.cluster?.includes('localhost') ? 'localnet' : 'devnet'} · slot {stats.slot}</span>}
      </p>

      <div style={{ ...card, background: 'linear-gradient(135deg, rgba(153,69,255,0.08), rgba(20,241,149,0.08))' }}>
        <strong style={{ fontSize: '0.9rem' }}>El problema:</strong>
        <span style={{ fontSize: '0.88rem', color: 'var(--color-text-secondary)' }}> en Bolivia el anticrético mueve $10.000–100.000 por contrato basándose solo en confianza y papel. Si el propietario no devuelve el dinero, el inquilino lo pierde. Aquí la devolución la ejecuta un programa — verificable en Solscan.</span>
      </div>

      <div style={card}>
        <h2 style={{ fontSize: '1rem', margin: '0 0 4px', display: 'flex', alignItems: 'center', gap: '8px' }}>
          <Wallet size={18} color="#9945FF" /> 1. Wallets embebidas invisibles
          {pasos.usuarios && <CheckCircle size={16} color="#14F195" />}
        </h2>
        <p style={{ fontSize: '0.82rem', color: 'var(--color-text-secondary)', margin: '0 0 8px' }}>Sin seed phrases ni extensiones — el usuario jamás ve criptografía.</p>
        <PasoBtn paso="usuarios" onClick={crearUsuarios}><Zap size={15} /> Crear usuarios demo</PasoBtn>
        <Resultado paso="usuarios" />
      </div>

      <div style={card}>
        <h2 style={{ fontSize: '1rem', margin: '0 0 4px', display: 'flex', alignItems: 'center', gap: '8px' }}>
          <Home size={18} color="#9945FF" /> 2. Registrar título on-chain
          {pasos.inmueble && <CheckCircle size={16} color="#14F195" />}
        </h2>
        <p style={{ fontSize: '0.82rem', color: 'var(--color-text-secondary)', margin: '0' }}>El hash del documento queda anclado públicamente — contra la doble venta de lotes.</p>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: '12px' }}>
          <div><label style={label}>ID inmueble</label><input style={input} value={inmuebleId} onChange={(e) => setInmuebleId(e.target.value)} /></div>
          <div><label style={label}>Documento de título</label><input style={input} value={docTexto} onChange={(e) => setDocTexto(e.target.value)} /></div>
        </div>
        <div style={{ marginTop: '12px' }}><PasoBtn paso="inmueble" onClick={registrarInmueble}><FileText size={15} /> Registrar on-chain</PasoBtn></div>
        <Resultado paso="inmueble" />
      </div>

      <div style={card}>
        <h2 style={{ fontSize: '1rem', margin: '0 0 4px', display: 'flex', alignItems: 'center', gap: '8px' }}>
          <ShieldCheck size={18} color="#9945FF" /> 3. Crear escrow de anticrético
          {pasos.escrow && <CheckCircle size={16} color="#14F195" />}
        </h2>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: '12px' }}>
          <div><label style={label}>Monto (USDC)</label><input style={input} type="number" value={monto} onChange={(e) => setMonto(e.target.value)} /></div>
          <div><label style={label}>Fin de contrato</label><input style={input} type="date" value={fechaFin} onChange={(e) => setFechaFin(e.target.value)} /></div>
        </div>
        <div style={{ marginTop: '12px' }}><PasoBtn paso="escrow" onClick={crearEscrow}><ShieldCheck size={15} /> Bloquear {Number(monto).toLocaleString()} USDC en escrow</PasoBtn></div>
        <Resultado paso="escrow" />
      </div>

      <div style={card}>
        <h2 style={{ fontSize: '1rem', margin: '0 0 8px', display: 'flex', alignItems: 'center', gap: '8px' }}>
          <Search size={18} color="#9945FF" /> 4. Verificación pública
        </h2>
        <label style={label}>PDA del escrow o inmueble</label>
        <input style={input} value={pdaConsulta} onChange={(e) => setPdaConsulta(e.target.value)} placeholder="Se rellena solo al completar pasos 2 o 3" />
        <div style={{ marginTop: '12px' }}><PasoBtn paso="historial" onClick={verHistorial}><Search size={15} /> Ver historial on-chain</PasoBtn></div>
        <Resultado paso="historial" />
      </div>

      <div style={card}>
        <h2 style={{ fontSize: '1rem', margin: '0 0 8px', display: 'flex', alignItems: 'center', gap: '8px' }}>
          <Landmark size={18} color="#9945FF" /> Ramp Pollar: BOB → USDC
        </h2>
        <p style={{ fontSize: '0.82rem', color: 'var(--color-text-secondary)', margin: '0' }}>El usuario paga con QR bancario boliviano y recibe USDC en Solana — sin Binance P2P ni fricción.</p>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: '12px' }}>
          <div><label style={label}>Monto en bolivianos</label><input style={input} type="number" value={montoBob} onChange={(e) => setMontoBob(e.target.value)} /></div>
        </div>
        <div style={{ marginTop: '12px' }}><PasoBtn paso="ramp" onClick={cotizar}><Landmark size={15} /> Cotizar con Pollar</PasoBtn></div>
        <Resultado paso="ramp" />
      </div>
    </div>
  );
};

export default EscrowAnticretico;
