import { Router, Request, Response } from 'express';
import { config } from '../config.js';

export const rampRouter = Router();

/**
 * Integración Pollar — ramp fiat↔crypto con corredor BOB.
 *
 * El flujo que resuelve el mayor bloqueador de adopción:
 *   Usuario paga con QR bancario boliviano → Pollar/Stereum → USDC (Polygon)
 *   → bridge CCTP automático → USDC en Solana → fondea el escrow.
 *   Y al revés: el propietario recibe bolivianos en su cuenta bancaria.
 *
 * Docs: https://docs.pollar.xyz — server API v3.
 * Requiere POLLAR_API_KEY en .env (solicitar en la plataforma Pollar).
 */
const POLLAR_API = 'https://server.api.pollar.xyz/v3';

function pollarHeaders(externalUserId: string): Record<string, string> {
  return {
    'Content-Type': 'application/json',
    'x-pollar-api-key': process.env.POLLAR_API_KEY ?? '',
    'x-pollar-external-user-id': externalUserId,
  };
}

/**
 * POST /api/ramp/cotizar — cotización de compra BOB → USDC Solana.
 * Body: { userId, montoBob }
 */
rampRouter.post('/ramp/cotizar', async (req: Request, res: Response) => {
  try {
    if (!process.env.POLLAR_API_KEY) {
      // Modo demo sin API key: cotización referencial
      const { montoBob } = req.body;
      const tasaUsdtBob = 6.96 * 1.35; // paralela aproximada — en prod viene del provider
      const bruto = Number(montoBob) / tasaUsdtBob;
      return res.json({
        modo: 'referencial_sin_apikey',
        montoBob,
        usdcEstimado: bruto * 0.972, // ~2.8% spread+fees agregador
        feesEstimados: '~2.8%',
        nota: 'Configura POLLAR_API_KEY para cotizaciones reales del provider Stereum (corredor BOB QR)',
      });
    }
    const r = await fetch(`${POLLAR_API}/quotes`, {
      method: 'POST',
      headers: pollarHeaders(String(req.body.userId)),
      body: JSON.stringify({
        fiatCurrency: 'BOB',
        cryptoCurrency: 'USDC',
        network: 'solana',
        amount: req.body.montoBob,
        type: 'onramp',
      }),
    });
    const data = await r.json();
    res.json(data);
  } catch (e: any) {
    res.status(500).json({ error: e.message });
  }
});

/**
 * POST /api/ramp/comprar — inicia la compra: devuelve el QR bancario para pagar en BOB.
 * Body: { userId, montoBob, destinoWallet }
 */
rampRouter.post('/ramp/comprar', async (req: Request, res: Response) => {
  try {
    if (!process.env.POLLAR_API_KEY) {
      return res.status(501).json({
        error: 'POLLAR_API_KEY no configurada',
        comoObtenerla: 'Regístrate en la plataforma Pollar / contacto docs.pollar.xyz — el corredor BOB lo opera Stereum',
      });
    }
    const r = await fetch(`${POLLAR_API}/onramp`, {
      method: 'POST',
      headers: pollarHeaders(String(req.body.userId)),
      body: JSON.stringify({
        fiatCurrency: 'BOB',
        cryptoCurrency: 'USDC',
        network: 'solana',
        amount: req.body.montoBob,
        destinationAddress: req.body.destinoWallet,
      }),
    });
    const data = await r.json();
    res.status(r.ok ? 201 : 400).json(data);
  } catch (e: any) {
    res.status(500).json({ error: e.message });
  }
});

/**
 * POST /api/ramp/vender — off-ramp: USDC Solana → BOB a cuenta bancaria boliviana.
 * Body: { userId, montoUsdc, cuentaBancaria }
 */
rampRouter.post('/ramp/vender', async (req: Request, res: Response) => {
  try {
    if (!process.env.POLLAR_API_KEY) {
      return res.status(501).json({ error: 'POLLAR_API_KEY no configurada' });
    }
    const r = await fetch(`${POLLAR_API}/offramp`, {
      method: 'POST',
      headers: pollarHeaders(String(req.body.userId)),
      body: JSON.stringify({
        fiatCurrency: 'BOB',
        cryptoCurrency: 'USDC',
        network: 'solana',
        amount: req.body.montoUsdc,
        bankAccount: req.body.cuentaBancaria,
      }),
    });
    const data = await r.json();
    res.status(r.ok ? 201 : 400).json(data);
  } catch (e: any) {
    res.status(500).json({ error: e.message });
  }
});

/** GET /api/ramp/estado/:orderId — estado de una orden de ramp. */
rampRouter.get('/ramp/estado/:orderId', async (req: Request, res: Response) => {
  try {
    if (!process.env.POLLAR_API_KEY) {
      return res.status(501).json({ error: 'POLLAR_API_KEY no configurada' });
    }
    const r = await fetch(`${POLLAR_API}/orders/${req.params.orderId}`, {
      headers: pollarHeaders('query'),
    });
    res.json(await r.json());
  } catch (e: any) {
    res.status(500).json({ error: e.message });
  }
});
