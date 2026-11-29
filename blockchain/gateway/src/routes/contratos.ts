import { Router, Request, Response } from 'express';
import { SystemProgram, SYSVAR_RENT_PUBKEY, PublicKey, Transaction } from '@solana/web3.js';
import { TOKEN_PROGRAM_ID } from '@solana/spl-token';
import BN from "bn.js";
import {
  escrowProgram,
  deriveEscrowPdas,
  relayerKeypair,
  opaqueRef,
  sha256Bytes,
  connection,
} from '../solana/programs.js';
import { decryptKeypair } from '../solana/keys.js';
import { query, queryOne } from '../db/database.js';
import { config } from '../config.js';

export const contratosRouter = Router();

const KIND_MAP: Record<string, any> = {
  anticretico: { anticretico: {} },
  alquiler: { garantiaAlquiler: {} },
  venta: { arrasVenta: {} },
};

/**
 * POST /api/contratos — crea y fondea un escrow on-chain.
 * Body: {
 *   contratoId, tipo ('anticretico'|'alquiler'|'venta'),
 *   inquilinoId, propietarioId, montoUsdc, fechaFin, diasGracia?,
 *   timeoutFavors? ('depositor'|'beneficiary'), termsHash
 * }
 *
 * El depositante es el inquilino (wallet embebida); el fee lo paga el relayer.
 */
contratosRouter.post('/contratos', async (req: Request, res: Response) => {
  try {
    const {
      contratoId, tipo, montoUsdc, fechaFin, diasGracia = 30,
      timeoutFavors = 'depositor', termsHash,
    } = req.body;
    if (!contratoId || !tipo || !montoUsdc || !fechaFin) {
      return res.status(400).json({ error: 'contratoId, tipo, montoUsdc y fechaFin son requeridos' });
    }
    if (!config.usdcMint) return res.status(500).json({ error: 'USDC_MINT no configurado' });

    // Resolver wallets de las partes desde la base
    const contrato = await queryOne<any>(
      `SELECT c.*, 
              ui.wallet_pubkey as inq_wallet, ui.wallet_encrypted as inq_enc,
              up.wallet_pubkey as prop_wallet
       FROM contratos c
       JOIN users ui ON ui.id = c.inquilino_id
       JOIN users up ON up.id = c.propietario_id
       WHERE c.id = $1`,
      [contratoId],
    );
    if (!contrato) return res.status(404).json({ error: 'Contrato no encontrado en la base — crea la fila en contratos primero (la demo la siembra el setup)' });
    if (!contrato.inq_enc) return res.status(400).json({ error: 'El inquilino no tiene wallet embebida' });

    const depositor = decryptKeypair(contrato.inq_enc);
    const beneficiary = new PublicKey(contrato.prop_wallet);
    const arbitrator = relayerKeypair().publicKey; // árbitro MVP: la plataforma
    const mint = new PublicKey(config.usdcMint);

    const contractRef = opaqueRef(contratoId);
    const program = escrowProgram();
    const { escrow, vault } = deriveEscrowPdas(program.programId, contractRef, mint);

    const amount = new BN(Math.round(Number(montoUsdc) * 1_000_000));
    const endTs = new BN(Math.floor(new Date(fechaFin).getTime() / 1000));
    const grace = new BN(diasGracia * 24 * 3600);
    const timeout = timeoutFavors === 'beneficiary' ? { beneficiary: {} } : { depositor: {} };
    const terms = termsHash ? sha256Bytes(termsHash) : sha256Bytes(String(contratoId));
    const kind = KIND_MAP[tipo] ?? { anticretico: {} };

    // ATA del depositante — deterministica (seeds: owner+mint+token program)
    const { getAssociatedTokenAddressSync } = await import('@solana/spl-token');
    const depositorAta = getAssociatedTokenAddressSync(mint, depositor.publicKey);

    const createIx = await program.methods
      .createEscrow(
        Array.from(contractRef) as any,
        kind,
        amount,
        endTs,
        grace,
        timeout,
        Array.from(terms) as any,
      )
      .accounts({
        escrow,
        vault,
        mint,
        beneficiary,
        arbitrator,
        depositor: depositor.publicKey,
        systemProgram: SystemProgram.programId,
        tokenProgram: TOKEN_PROGRAM_ID,
        rent: SYSVAR_RENT_PUBKEY,
      })
      .instruction();

    const fundIx = await program.methods
      .fundEscrow()
      .accounts({
        escrow,
        vault,
        depositorAta,
        depositor: depositor.publicKey,
        tokenProgram: TOKEN_PROGRAM_ID,
      })
      .instruction();

    const tx = new Transaction().add(createIx).add(fundIx);
    tx.feePayer = relayerKeypair().publicKey; // gasless para el usuario
    tx.recentBlockhash = (await connection.getLatestBlockhash()).blockhash;
    tx.partialSign(depositor, relayerKeypair());
    const sig = await connection.sendRawTransaction(tx.serialize());
    await connection.confirmTransaction(sig, 'confirmed');

    await query(
      `UPDATE contratos SET escrow_pda=$1, vault_address=$2, escrow_state='Funded', escrow_tx_signature=$3 WHERE id=$4`,
      [escrow.toBase58(), vault.toBase58(), sig, contratoId],
    );

    res.status(201).json({
      ok: true,
      escrowPda: escrow.toBase58(),
      vault: vault.toBase58(),
      txSignature: sig,
      explorer: `https://solscan.io/tx/${sig}?cluster=devnet`,
    });
  } catch (e: any) {
    res.status(500).json({ error: e.message });
  }
});

/**
 * GET /api/contratos/:pda/estado — lee el estado on-chain del escrow.
 */
contratosRouter.get('/contratos/:pda/estado', async (req: Request, res: Response) => {
  try {
    const program = escrowProgram();
    const escrow: any = await (program.account as any).escrow.fetch(new PublicKey(req.params.pda));
    res.json({
      state: escrow.state,
      kind: escrow.kind,
      amount: escrow.amount.toString(),
      endTs: escrow.endTs.toString(),
      depositor: escrow.depositor.toBase58(),
      beneficiary: escrow.beneficiary.toBase58(),
    });
  } catch (e: any) {
    res.status(404).json({ error: 'Escrow no encontrado on-chain', detalle: e.message });
  }
});
