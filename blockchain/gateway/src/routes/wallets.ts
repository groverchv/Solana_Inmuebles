import { Router, Request, Response } from 'express';
import { Keypair } from '@solana/web3.js';
import { encryptKeypair } from '../solana/keys.js';
import { query, queryOne } from '../db/database.js';

export const walletsRouter = Router();

/**
 * POST /api/wallets — crea wallet embebida para un usuario.
 * El usuario jamás ve una seed phrase: el keypair se cifra server-side.
 * Body: { userId } o { email, fullName, role } para crear usuario+wallet.
 */
walletsRouter.post('/wallets', async (req: Request, res: Response) => {
  try {
    const { userId, email, fullName, role } = req.body;

    let user;
    if (userId) {
      user = await queryOne<any>(`SELECT * FROM users WHERE id=$1`, [userId]);
    } else if (email) {
      user = await queryOne<any>(
        `INSERT INTO users (email, full_name, role) VALUES ($1,$2,$3)
         ON CONFLICT (email) DO UPDATE SET email=EXCLUDED.email RETURNING *`,
        [email, fullName ?? '', role ?? 'inquilino'],
      );
    }
    if (!user) return res.status(404).json({ error: 'Usuario no encontrado ni creado' });
    if (user.wallet_pubkey) {
      return res.json({ ok: true, wallet: user.wallet_pubkey, existente: true });
    }

    const keypair = Keypair.generate();
    const encrypted = encryptKeypair(keypair);

    await query(
      `UPDATE users SET wallet_pubkey=$1, wallet_encrypted=$2, wallet_created_at=now() WHERE id=$3`,
      [keypair.publicKey.toBase58(), encrypted, user.id],
    );

    res.status(201).json({
      ok: true,
      userId: user.id,
      wallet: keypair.publicKey.toBase58(),
      nota: 'Wallet embebida creada. El secret jamás sale del servidor cifrado.',
    });
  } catch (e: any) {
    res.status(500).json({ error: e.message });
  }
});

walletsRouter.get('/wallets/:userId', async (req: Request, res: Response) => {
  const user = await queryOne<any>(`SELECT wallet_pubkey, wallet_created_at FROM users WHERE id=$1`, [req.params.userId]);
  if (!user) return res.status(404).json({ error: 'Usuario no encontrado' });
  res.json({ wallet: user.wallet_pubkey, creada: user.wallet_created_at });
});
