/**
 * Setup de demo end-to-end en localnet:
 * 1. Airdrop SOL al relayer (localnet ilimitado)
 * 2. Inicializa config del registry
 * 3. Crea mint USDC mock (6 dec) y lo escribe en .env
 * 4. Crea usuarios demo (inquilino/propietario) con wallets embebidas cifradas
 * 5. Crea ATA del inquilino + mintea 100k USDC
 * 6. Siembra fila de contrato en Supabase
 *
 * Uso: npx tsx scripts/demo-setup.ts   (desde solana-gateway)
 */
import { Keypair, SystemProgram, PublicKey, LAMPORTS_PER_SOL } from '@solana/web3.js';
import { createMint, getOrCreateAssociatedTokenAccount, mintTo } from '@solana/spl-token';
import * as anchor from '@coral-xyz/anchor';
import { readFileSync, writeFileSync } from 'node:fs';
import { connection, registryProgram, deriveRegistryConfig, relayerKeypair } from '../src/solana/programs.js';
import { encryptKeypair } from '../src/solana/keys.js';
import { query, queryOne } from '../src/db/database.js';

const DEMO_CONTRATO_ID = '00000000-0000-4000-8000-000000000001';

async function main() {
  const relayer = relayerKeypair();
  console.log('relayer:', relayer.publicKey.toBase58());

  // 1. SOL para operar (localnet — ilimitado)
  const bal = await connection.getBalance(relayer.publicKey);
  if (bal < 2 * LAMPORTS_PER_SOL) {
    const sig = await connection.requestAirdrop(relayer.publicKey, 5 * LAMPORTS_PER_SOL);
    await connection.confirmTransaction(sig);
    console.log('airdrop ok');
  }

  // 2. Config del registry
  const program = registryProgram();
  const configPda = deriveRegistryConfig(program.programId);
  const existing = await connection.getAccountInfo(configPda);
  if (!existing) {
    const tx = await program.methods
      .initializeConfig()
      .accounts({ config: configPda, authority: relayer.publicKey, systemProgram: SystemProgram.programId })
      .signers([relayer])
      .rpc();
    console.log('registry config inicializado, tx:', tx);
  } else {
    console.log('registry config ya existia');
  }

  // 3. Mint USDC mock
  let mintAddress = process.env.USDC_MINT;
  if (!mintAddress) {
    const mint = await createMint(connection, relayer, relayer.publicKey, null, 6);
    mintAddress = mint.toBase58();
    // persistir en .env
    const env = readFileSync('.env', 'utf8').replace(/USDC_MINT=.*/, 'USDC_MINT=' + mintAddress);
    writeFileSync('.env', env);
    console.log('mint USDC mock creado:', mintAddress, '(escrito en .env — REINICIA el gateway)');
  } else {
    console.log('usando mint existente:', mintAddress);
  }
  const mint = new PublicKey(mintAddress);

  // 4+5. Usuarios demo con wallets embebidas + ATAs
  const usuarios: Array<[string, string, string]> = [
    ['inquilino@demo.bo', 'Inquilino Demo', 'inquilino'],
    ['propietario@demo.bo', 'Propietario Demo', 'propietario'],
  ];
  const ids: Record<string, string> = {};
  for (const [email, nombre, rol] of usuarios) {
    let user = await queryOne<any>('SELECT * FROM users WHERE email=$1', [email]);
    if (!user?.wallet_encrypted) {
      const kp = Keypair.generate();
      const enc = encryptKeypair(kp);
      user = await queryOne<any>(
        `INSERT INTO users (email, full_name, role, wallet_pubkey, wallet_encrypted, wallet_created_at)
         VALUES ($1,$2,$3,$4,$5,now())
         ON CONFLICT (email) DO UPDATE SET wallet_pubkey=$4, wallet_encrypted=$5, wallet_created_at=now()
         RETURNING *`,
        [email, nombre, rol, kp.publicKey.toBase58(), enc],
      );
      console.log(`usuario ${rol}: wallet ${kp.publicKey.toBase58()}`);
    } else {
      console.log(`usuario ${rol}: ya existia`);
    }
    ids[rol] = user.id;
  }

  // ATA + fondos del inquilino
  const inqUser = await queryOne<any>('SELECT * FROM users WHERE email=$1', ['inquilino@demo.bo']);
  const inqPubkey = new PublicKey(inqUser.wallet_pubkey);
  const ata = await getOrCreateAssociatedTokenAccount(connection, relayer, mint, inqPubkey);
  if (Number(ata.amount) < 50_000 * 1e6) {
    await mintTo(connection, relayer, mint, ata.address, relayer, 100_000 * 1e6);
    console.log('100k USDC minteados al inquilino');
  }
  // SOL para el inquilino (fees los paga relayer pero por si acaso)
  const sig = await connection.requestAirdrop(inqPubkey, LAMPORTS_PER_SOL);
  await connection.confirmTransaction(sig);

  // 6. Inmueble + contrato semilla
  const DEMO_INMUEBLE_ID = '00000000-0000-4000-8000-000000000001';
  await query(
    `INSERT INTO inmuebles (id, propietario_id, titulo, descripcion, ciudad, zona, registry_status)
     VALUES ($1, $2, 'Lote demo Santa Cruz', 'Lote 15 Manzano 8 UV-42', 'Santa Cruz de la Sierra', 'UV-42', 'pending')
     ON CONFLICT (id) DO NOTHING`,
    [DEMO_INMUEBLE_ID, ids['propietario']],
  );
  console.log('inmueble semilla:', DEMO_INMUEBLE_ID);
  await query(
    `INSERT INTO contratos (id, tipo, estado, inmueble_id, inquilino_id, propietario_id, monto_usd, fecha_inicio, fecha_fin)
     VALUES ($1, 'anticretico', 'borrador', $4, $2, $3, 25000, CURRENT_DATE, CURRENT_DATE + 365)
     ON CONFLICT (id) DO NOTHING`,
    [DEMO_CONTRATO_ID, ids['inquilino'], ids['propietario'], DEMO_INMUEBLE_ID],
  );
  console.log('contrato semilla:', DEMO_CONTRATO_ID);
  console.log('SETUP_DEMO_OK');
  process.exit(0);
}

main().catch((e) => { console.error('SETUP_ERROR:', e.message); process.exit(1); });
