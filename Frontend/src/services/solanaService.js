import axios from 'axios';

/**
 * Servicio de la capa Solana — escrow de anticrético/garantías en USDC,
 * registro de títulos y recibos de pago on-chain.
 *
 * Habla con solana-gateway (Node/TS) que a su vez firma y envía
 * transacciones a los programas Anchor desplegados.
 * Integracion con la capa Solana (programas Anchor).
 */
const GATEWAY_URL = import.meta.env.VITE_SOLANA_GATEWAY_URL || 'http://localhost:4000/api';

const gateway = axios.create({
  baseURL: GATEWAY_URL,
  headers: { 'Content-Type': 'application/json' },
  timeout: 60000, // las transacciones on-chain pueden tardar unos segundos
});

const solanaService = {
  /** Estado del gateway y de la red Solana. */
  health: async () => (await gateway.get('/health')).data,
  stats: async () => (await gateway.get('/stats')).data,

  /** Crea (o recupera) la wallet embebida de un usuario — invisible, sin seed phrase. */
  crearWallet: async ({ userId, email, fullName, role }) =>
    (await gateway.post('/wallets', { userId, email, fullName, role })).data,

  /** Registra el hash del título de un inmueble on-chain (anti doble-venta). */
  registrarInmueble: async ({ inmuebleId, titulo, propietarioId, direccion, hashTituloPropiedad }) =>
    (await gateway.post('/inmuebles', { inmuebleId, titulo, propietarioId, direccion, hashTituloPropiedad })).data,

  /** Verifica un documento contra lo anclado on-chain. */
  verificarInmueble: async ({ inmuebleId, hashDocumento }) =>
    (await gateway.post('/inmuebles/verificar', { inmuebleId, hashDocumento })).data,

  /** Estado on-chain del registro de un inmueble. */
  consultarInmueble: async (inmuebleId) => (await gateway.get(`/consultar/${inmuebleId}`)).data,

  /**
   * Crea y fondea el escrow del contrato (anticrético/garantía/arras).
   * Los fondos quedan bloqueados por el programa — no por personas.
   */
  crearEscrow: async ({ contratoId, tipo, montoUsdc, fechaFin, diasGracia, timeoutFavors }) =>
    (await gateway.post('/contratos', { contratoId, tipo, montoUsdc, fechaFin, diasGracia, timeoutFavors })).data,

  /** Estado on-chain de un escrow por su PDA. */
  estadoEscrow: async (pda) => (await gateway.get(`/contratos/${pda}/estado`)).data,

  /** Historial público de transacciones de cualquier cuenta — la auditoría inmutable. */
  historial: async (pda) => (await gateway.get(`/historial/${pda}`)).data,

  /** Reporta un pago off-chain (QR/efectivo) para construir reputación crediticia. */
  reportarPago: async ({ contratoId, periodo, montoUsdc, metodo }) =>
    (await gateway.post('/pagos/reportar', { contratoId, periodo, montoUsdc, metodo })).data,

  /** Cotización del ramp Pollar: BOB (QR bancario) → USDC Solana. */
  cotizarRamp: async ({ userId, montoBob }) =>
    (await gateway.post('/ramp/cotizar', { userId, montoBob })).data,
};

export default solanaService;
