import * as anchor from '@coral-xyz/anchor';
import { Connection, PublicKey, Keypair } from '@solana/web3.js';
import { config } from '../config.js';
import { loadSystemKeypair } from './keys.js';

import registryIdl from '../../idl/agri_registry.json' with { type: 'json' };
import escrowIdl from '../../idl/agri_escrow.json' with { type: 'json' };
import paymentsIdl from '../../idl/agri_payments.json' with { type: 'json' };

/**
 * Clientes Anchor de los 3 programas + utilidades de derivación de PDAs.
 * El provider usa la autoridad del sistema como wallet por defecto;
 * las transacciones de usuarios se firman explícitamente con sus keypairs.
 */

export const connection = new Connection(config.solanaRpcUrl, 'confirmed');

let _authority: Keypair | null = null;
export function authorityKeypair(): Keypair {
  if (!_authority) _authority = loadSystemKeypair(config.authorityKeypairPath);
  return _authority;
}

let _relayer: Keypair | null = null;
export function relayerKeypair(): Keypair {
  if (!_relayer) _relayer = loadSystemKeypair(config.relayerKeypairPath);
  return _relayer;
}

function makeProvider(): anchor.AnchorProvider {
  const wallet = new anchor.Wallet(authorityKeypair());
  return new anchor.AnchorProvider(connection, wallet, {
    commitment: 'confirmed',
    preflightCommitment: 'confirmed',
  });
}

let _provider: anchor.AnchorProvider | null = null;
export function provider(): anchor.AnchorProvider {
  if (!_provider) _provider = makeProvider();
  return _provider;
}

export function registryProgram(): anchor.Program {
  return new anchor.Program(registryIdl as anchor.Idl, provider());
}

export function escrowProgram(): anchor.Program {
  return new anchor.Program(escrowIdl as anchor.Idl, provider());
}

export function paymentsProgram(): anchor.Program {
  return new anchor.Program(paymentsIdl as anchor.Idl, provider());
}

// =========================================================================
//  Derivación de PDAs — debe coincidir exactamente con los programas Rust
// =========================================================================

export function deriveRegistryConfig(programId: PublicKey): PublicKey {
  return PublicKey.findProgramAddressSync([Buffer.from('config')], programId)[0];
}

export function derivePropertyPda(programId: PublicKey, propertyId: string): PublicKey {
  return PublicKey.findProgramAddressSync(
    [Buffer.from('property'), Buffer.from(propertyId)],
    programId,
  )[0];
}

export function deriveEscrowPdas(programId: PublicKey, contractRef: Buffer, mint: PublicKey) {
  const [escrow] = PublicKey.findProgramAddressSync(
    [Buffer.from('escrow'), contractRef, mint.toBuffer()],
    programId,
  );
  const [vault] = PublicKey.findProgramAddressSync(
    [Buffer.from('vault'), escrow.toBuffer()],
    programId,
  );
  return { escrow, vault };
}

export function derivePaymentPda(programId: PublicKey, contractRef: Buffer, period: number | bigint): PublicKey {
  const periodBuf = Buffer.alloc(8);
  periodBuf.writeBigUInt64LE(BigInt(period));
  return PublicKey.findProgramAddressSync(
    [Buffer.from('payment'), contractRef, periodBuf],
    programId,
  )[0];
}

// =========================================================================
//  Hashes opacos — nunca datos personales on-chain
// =========================================================================

import crypto from 'node:crypto';

export function sha256Hex(data: string | Buffer): string {
  return crypto.createHash('sha256').update(data).digest('hex');
}

export function sha256Bytes(data: string | Buffer): Buffer {
  return crypto.createHash('sha256').update(data).digest();
}

/** Referencia opaca de un ID de usuario/contrato del backend. */
export function opaqueRef(id: string | number | Buffer): Buffer {
  const buf = Buffer.isBuffer(id) ? id : Buffer.from(String(id));
  return crypto.createHash('sha256').update(buf).digest();
}
