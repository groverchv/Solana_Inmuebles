import { Router, Request, Response } from 'express';
import { SystemProgram, PublicKey, Transaction } from '@solana/web3.js';
import { TOKEN_PROGRAM_ID } from '@solana/spl-token';
import BN from "bn.js";
import {
  paymentsProgram,
  derivePaymentPda,
  relayerKeypair,
  opaqueRef,
  connection,
} from '../solana/programs.js';
import { decryptKeypair } from '../solana/keys.js';
import { queryOne } from '../db/database.js';

export const pagosRouter = Router();

const METHOD_MAP: Record<string, any> = {
  qr: { qrBolivia: {} },
  efectivo: { cash: {} },
  transferencia: { bankTransfer: {} },
};

/**
 * POST /api/pagos/reportar — reporta un pago off-chain (QR/efectivo/transferencia).
 * Nace en estado Reported; el receptor confirma después.
 * Body: { contratoId, periodo, montoUsdc, metodo }
 */
pagosRouter.post('/pagos/reportar', async (req: Request, res: Response) => {
  try {
    const { contratoId, periodo, montoUsdc, metodo } = req.body;
    const contrato = await queryOne<any>(
      `SELECT c.*, ui.wallet_encrypted as pagador_enc, up.wallet_pubkey as receptor_wallet
       FROM contratos c
       JOIN users ui ON ui.id = c.inquilino_id
       JOIN users up ON up.id = c.propietario_id
       WHERE c.id = $1`,
      [contratoId],
    );
    if (!contrato) return res.status(404).json({ error: 'Contrato no encontrado' });

    const payer = decryptKeypair(contrato.pagador_enc);
    const recipient = new PublicKey(contrato.receptor_wallet);
    const contractRef = opaqueRef(contratoId);
    const program = paymentsProgram();
    const receipt = derivePaymentPda(program.programId, contractRef, Number(periodo));

    const method = METHOD_MAP[metodo] ?? { qrBolivia: {} };
    const amount = new BN(Math.round(Number(montoUsdc) * 1_000_000));

    const ix = await program.methods
      .reportPaymentOffchain(Array.from(contractRef) as any, new BN(Number(periodo)), amount, method)
      .accounts({
        receipt,
        recipient,
        payer: payer.publicKey,
        systemProgram: SystemProgram.programId,
      })
      .instruction();

    const tx = new Transaction().add(ix);
    tx.feePayer = relayerKeypair().publicKey;
    tx.recentBlockhash = (await connection.getLatestBlockhash()).blockhash;
    tx.partialSign(payer, relayerKeypair());
    const sig = await connection.sendRawTransaction(tx.serialize());
    await connection.confirmTransaction(sig, 'confirmed');

    res.status(201).json({
      ok: true,
      receiptPda: receipt.toBase58(),
      txSignature: sig,
      explorer: `https://solscan.io/tx/${sig}?cluster=devnet`,
    });
  } catch (e: any) {
    res.status(500).json({ error: e.message });
  }
});

/**
 * POST /api/pagos/confirmar — el receptor confirma un pago reportado.
 * Body: { contratoId, periodo, receptorUserId }
 */
pagosRouter.post('/pagos/confirmar', async (req: Request, res: Response) => {
  try {
    const { contratoId, periodo, receptorUserId } = req.body;
    const user = await queryOne<any>(`SELECT wallet_encrypted FROM users WHERE id=$1`, [receptorUserId]);
    if (!user?.wallet_encrypted) return res.status(400).json({ error: 'Usuario sin wallet' });

    const recipient = decryptKeypair(user.wallet_encrypted);
    const contractRef = opaqueRef(contratoId);
    const program = paymentsProgram();
    const receipt = derivePaymentPda(program.programId, contractRef, Number(periodo));

    const ix = await program.methods
      .confirmPayment()
      .accounts({ receipt, recipient: recipient.publicKey })
      .instruction();

    const tx = new Transaction().add(ix);
    tx.feePayer = relayerKeypair().publicKey;
    tx.recentBlockhash = (await connection.getLatestBlockhash()).blockhash;
    tx.partialSign(recipient, relayerKeypair());
    const sig = await connection.sendRawTransaction(tx.serialize());
    await connection.confirmTransaction(sig, 'confirmed');

    res.json({ ok: true, txSignature: sig, explorer: `https://solscan.io/tx/${sig}?cluster=devnet` });
  } catch (e: any) {
    res.status(500).json({ error: e.message });
  }
});

/**
 * GET /api/pagos/historial/:contractRef — recibos on-chain de un contrato.
 * La reputación crediticia: lectura pública sin permiso.
 */
pagosRouter.get('/pagos/historial/:contratoId', async (req: Request, res: Response) => {
  try {
    const program = paymentsProgram();
    const contractRef = opaqueRef(req.params.contratoId);
    // getProgramAccounts con filtro memcmp sobre contract_ref (offset 8 del discriminator)
    const accounts = await connection.getProgramAccounts(program.programId, {
      filters: [{ memcmp: { offset: 8, bytes: contractRef.toString('base64') as any } }],
    });
    res.json({
      total: accounts.length,
      recibos: accounts.map((a) => ({ pda: a.pubkey.toBase58() })),
    });
  } catch (e: any) {
    res.status(500).json({ error: e.message });
  }
});
