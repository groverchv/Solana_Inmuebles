import { Router, Request, Response } from 'express';
import { SystemProgram } from '@solana/web3.js';
import {
  registryProgram,
  deriveRegistryConfig,
  derivePropertyPda,
  authorityKeypair,
  sha256Bytes,
  opaqueRef,
} from '../solana/programs.js';
import { query, queryOne } from '../db/database.js';

export const inmueblesRouter = Router();

/**
 * POST /api/inmuebles — registra un inmueble on-chain.
 * Body: { inmuebleId, titulo, propietarioId, direccion, hashTituloPropiedad }
 * Compatible con el shape del antiguo gateway Fabric.
 */
inmueblesRouter.post('/inmuebles', async (req: Request, res: Response) => {
  try {
    const { inmuebleId, titulo, propietarioId, direccion, hashTituloPropiedad } = req.body;
    if (!inmuebleId || !propietarioId || !hashTituloPropiedad) {
      return res.status(400).json({ error: 'inmuebleId, propietarioId y hashTituloPropiedad son requeridos' });
    }

    const program = registryProgram();
    const config = deriveRegistryConfig(program.programId);
    const property = derivePropertyPda(program.programId, String(inmuebleId));

    // Hashes opacos — jamás datos personales on-chain
    const docHash = Buffer.from(hashTituloPropiedad, 'hex').length === 32
      ? Buffer.from(hashTituloPropiedad, 'hex')
      : sha256Bytes(hashTituloPropiedad);
    const ownerRef = opaqueRef(propietarioId);

    // Outbox: registrar intención primero — confiabilidad antes que velocidad
    const outboxRow = await queryOne<{ id: string }>(
      `INSERT INTO chain_tx_outbox (operation, payload, status) VALUES ($1, $2, 'submitted') RETURNING id`,
      ['register_property', { inmuebleId, property: property.toBase58() }],
    );

    const tx = await program.methods
      .registerProperty(String(inmuebleId), Array.from(docHash), Array.from(ownerRef))
      .accounts({
        config,
        propertyRecord: property,
        authority: authorityKeypair().publicKey,
        systemProgram: SystemProgram.programId,
      })
      .rpc();

    await query(
      `UPDATE chain_tx_outbox SET status='confirmed', tx_signature=$1, updated_at=now() WHERE id=$2`,
      [tx, outboxRow!.id],
    );

    await query(
      `UPDATE inmuebles SET property_pda=$1, register_tx_signature=$2, registry_status='verified', doc_hash=$3 WHERE id=$4`,
      [property.toBase58(), tx, docHash.toString('hex'), inmuebleId],
    ).catch(() => {/* el registro DB del inmueble puede no existir aún en demo */});

    res.status(201).json({
      ok: true,
      propertyPda: property.toBase58(),
      txSignature: tx,
      explorer: `https://solscan.io/tx/${tx}?cluster=devnet`,
    });
  } catch (e: any) {
    res.status(500).json({ error: e.message });
  }
});

/**
 * PUT /api/inmuebles/transferir — transfiere propiedad.
 * Body: { id, nuevoPropietarioId, nuevoHashTitulo }
 */
inmueblesRouter.put('/inmuebles/transferir', async (req: Request, res: Response) => {
  try {
    const { id, nuevoPropietarioId, nuevoHashTitulo } = req.body;
    const program = registryProgram();
    const config = deriveRegistryConfig(program.programId);
    const property = derivePropertyPda(program.programId, String(id));

    const docHash = Buffer.from(nuevoHashTitulo, 'hex').length === 32
      ? Buffer.from(nuevoHashTitulo, 'hex')
      : sha256Bytes(nuevoHashTitulo);
    const ownerRef = opaqueRef(nuevoPropietarioId);

    const tx = await program.methods
      .transferProperty(Array.from(ownerRef), Array.from(docHash))
      .accounts({ config, propertyRecord: property, authority: authorityKeypair().publicKey })
      .rpc();

    res.json({ ok: true, txSignature: tx, explorer: `https://solscan.io/tx/${tx}?cluster=devnet` });
  } catch (e: any) {
    res.status(500).json({ error: e.message });
  }
});

/**
 * POST /api/inmuebles/verificar — verificación pública de un documento.
 * Body: { inmuebleId, hashDocumento } — compara contra lo anclado on-chain.
 */
inmueblesRouter.post('/inmuebles/verificar', async (req: Request, res: Response) => {
  try {
    const { inmuebleId, hashDocumento } = req.body;
    const program = registryProgram();
    const property = derivePropertyPda(program.programId, String(inmuebleId));

    const record: any = await (program.account as any).propertyRecord.fetch(property);
    const onchainHash = Buffer.from(record.docHash as number[]).toString('hex');
    const provided = hashDocumento.length === 64 ? hashDocumento : sha256Bytes(hashDocumento).toString('hex');

    res.json({
      coincide: onchainHash === provided,
      estado: record.status,
      hashOnChain: onchainHash,
      propertyPda: property.toBase58(),
    });
  } catch (e: any) {
    res.status(404).json({ error: 'Inmueble no registrado on-chain', detalle: e.message });
  }
});
