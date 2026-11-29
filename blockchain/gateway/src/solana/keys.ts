import { Keypair } from '@solana/web3.js';
import bs58 from 'bs58';
import crypto from 'node:crypto';
import fs from 'node:fs';
import { config } from '../config.js';

/**
 * Gestión de llaves: wallets embebidas de usuarios cifradas con AES-256-GCM
 * y llaves del sistema (relayer fee-payer, autoridad del registry).
 *
 * Modelo MVP: el usuario jamás ve una seed phrase. Su keypair se genera
 * server-side, se cifra con la llave maestra y se guarda en la base.
 * Migración futura: exportación a self-custody o proveedores (Privy/Para).
 */

function masterKeyBytes(): Buffer {
  const hex = config.masterKey;
  const key = Buffer.from(hex, 'hex');
  if (key.length !== 32) throw new Error('MASTER_KEY debe ser 32 bytes en hex (64 caracteres)');
  return key;
}

/** Cifra la secret key de un keypair → string portable `v1:iv:tag:cipher` (hex). */
export function encryptKeypair(keypair: Keypair): string {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', masterKeyBytes(), iv);
  const secret = Buffer.from(keypair.secretKey);
  const encrypted = Buffer.concat([cipher.update(secret), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `v1:${iv.toString('hex')}:${tag.toString('hex')}:${encrypted.toString('hex')}`;
}

/** Descifra un keypair desde su representación cifrada. */
export function decryptKeypair(payload: string): Keypair {
  const [v, ivHex, tagHex, dataHex] = payload.split(':');
  if (v !== 'v1') throw new Error('Formato de keypair cifrado desconocido');
  const decipher = crypto.createDecipheriv('aes-256-gcm', masterKeyBytes(), Buffer.from(ivHex, 'hex'));
  decipher.setAuthTag(Buffer.from(tagHex, 'hex'));
  const secret = Buffer.concat([decipher.update(Buffer.from(dataHex, 'hex')), decipher.final()]);
  return Keypair.fromSecretKey(new Uint8Array(secret));
}

/** Carga un keypair del sistema desde disco (formato solana-keygen JSON). */
export function loadSystemKeypair(path: string): Keypair {
  if (!fs.existsSync(path)) {
    throw new Error(`Keypair del sistema no existe: ${path} — generar con solana-keygen o scripts/init-keys`);
  }
  const raw = JSON.parse(fs.readFileSync(path, 'utf8'));
  return Keypair.fromSecretKey(new Uint8Array(raw));
}

export function pubkeyBase58(keypair: Keypair): string {
  return bs58.encode(keypair.publicKey.toBytes());
}
