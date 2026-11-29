import { Router, Request, Response } from 'express';
import { PublicKey } from '@solana/web3.js';
import { connection, registryProgram, derivePropertyPda, deriveRegistryConfig } from '../solana/programs.js';

export const consultaRouter = Router();

/** GET /api/consultar/:inmuebleId — estado on-chain del registro de un inmueble. */
consultaRouter.get('/consultar/:inmuebleId', async (req: Request, res: Response) => {
  try {
    const program = registryProgram();
    const property = derivePropertyPda(program.programId, req.params.inmuebleId);
    const record: any = await (program.account as any).propertyRecord.fetch(property);
    res.json({
      propertyPda: property.toBase58(),
      status: record.status,
      docHash: Buffer.from(record.docHash as number[]).toString('hex'),
      createdAt: record.createdAt.toString(),
      updatedAt: record.updatedAt.toString(),
    });
  } catch (e: any) {
    res.status(404).json({ error: 'No registrado on-chain', detalle: e.message });
  }
});

/** GET /api/historial/:pda — historial de transacciones de cualquier cuenta. La auditoría pública. */
consultaRouter.get('/historial/:pda', async (req: Request, res: Response) => {
  try {
    const pubkey = new PublicKey(req.params.pda);
    const sigs = await connection.getSignaturesForAddress(pubkey, { limit: 50 });
    res.json({
      cuenta: req.params.pda,
      total: sigs.length,
      historial: sigs.map((s) => ({
        signature: s.signature,
        tiempo: s.blockTime ? new Date(s.blockTime * 1000).toISOString() : null,
        error: s.err,
        explorer: `https://solscan.io/tx/${s.signature}?cluster=devnet`,
      })),
    });
  } catch (e: any) {
    res.status(500).json({ error: e.message });
  }
});

/** GET /api/stats — estado de la red y del registry. */
consultaRouter.get('/stats', async (_req: Request, res: Response) => {
  try {
    const [health, epochInfo, slot] = await Promise.all([
      connection.getVersion().then(v => v['solana-core'] ?? 'ok').catch(() => 'desconocido'),
      connection.getEpochInfo(),
      connection.getSlot(),
    ]);
    res.json({
      red: health,
      epoch: epochInfo.epoch,
      slot,
      cluster: connection.rpcEndpoint.includes('devnet') ? 'devnet' : connection.rpcEndpoint,
    });
  } catch (e: any) {
    res.status(500).json({ error: e.message });
  }
});

/** GET /api/health */
consultaRouter.get('/health', (_req: Request, res: Response) => {
  res.json({ status: 'UP', mode: 'SOLANA', timestamp: new Date().toISOString() });
});
