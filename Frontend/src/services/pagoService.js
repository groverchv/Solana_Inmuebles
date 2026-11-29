/**
 * Servicio de pagos — escrow USDC en Solana + ramp Pollar (BOB QR).
 * Los pagos on-chain van al solana-gateway (:4000); los QR manuales al backend Django.
 */
import api from './api';
import { GATEWAY_URL } from '../config';

const GATEWAY = GATEWAY_URL;

const pagoService = {
  /** Contratos disponibles para pago (backend Django). */
  obtenerContratosParaPago: async (tipoOperacion) => {
    const params = new URLSearchParams();
    if (tipoOperacion) params.append('tipo_operacion', tipoOperacion);
    const { data } = await api.get(`/pagos/pagos/contratos/?${params.toString()}`);
    return data;
  },

  /** Crear escrow anticrético/alquiler on-chain (solana-gateway). */
  crearEscrow: async (payload) => {
    const res = await fetch(`${GATEWAY}/contratos`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    return res.json();
  },

  /** Estado on-chain del escrow de un contrato. */
  estadoEscrow: async (contratoId) => {
    const res = await fetch(`${GATEWAY}/contratos/${contratoId}`);
    return res.json();
  },

  /** Cotización ramp BOB → USDC (Pollar). */
  cotizarRamp: async (montoBob) => {
    const res = await fetch(`${GATEWAY}/ramp/cotizacion?monto_bob=${montoBob}`);
    return res.json();
  },

  /** Historial auditable on-chain de una cuenta. */
  historialOnChain: async (cuenta) => {
    const res = await fetch(`${GATEWAY}/consulta/cuenta/${cuenta}`);
    return res.json();
  },
};

export default pagoService;
