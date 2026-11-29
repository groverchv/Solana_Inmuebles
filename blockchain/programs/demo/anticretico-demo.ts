/**
 * Demo end-to-end en devnet: ciclo completo de un anticrético.
 *
 * Ejecuta: crear escrow + fondear → aceptar → vencer → timeout reclamado
 * por el inquilino SOLO, sin firma del propietario.
 *
 * Todas las transacciones quedan públicamente verificables en Solscan devnet.
 *
 * Uso: npx ts-node demo/anticretico-demo.ts
 */
import * as anchor from "@coral-xyz/anchor";
import { Program, BN } from "@coral-xyz/anchor";
import {
  createMint,
  createAccount,
  mintTo,
  getAccount,
  TOKEN_PROGRAM_ID,
} from "@solana/spl-token";
import { Keypair, PublicKey, SystemProgram, SYSVAR_RENT_PUBKEY, Transaction } from "@solana/web3.js";
import { randomBytes } from "crypto";
import { AgriEscrow } from "../target/types/agri_escrow";

const DECIMALS = 6;

async function main() {
  const provider = anchor.AnchorProvider.env();
  anchor.setProvider(provider);
  const program = anchor.workspace.AgriEscrow as Program<AgriEscrow>;
  const connection = provider.connection;
  const payer = (provider.wallet as any).payer as Keypair;

  console.log("=== DEMO ANTICRÉTICO EN DEVNET ===");
  console.log("Programa:", program.programId.toBase58());
  console.log("Cluster:", connection.rpcEndpoint);

  // 1. Participantes
  const inquilino = Keypair.generate();
  const propietario = Keypair.generate();
  const arbitro = Keypair.generate();
  console.log("\nInquilino:  ", inquilino.publicKey.toBase58());
  console.log("Propietario:", propietario.publicKey.toBase58());

  // 2. Airdrop devnet al inquilino para fees
  console.log("\nSolicitando airdrop devnet...");
  try {
    const sig = await connection.requestAirdrop(inquilino.publicKey, 1 * anchor.web3.LAMPORTS_PER_SOL);
    await connection.confirmTransaction(sig);
  } catch {
    console.log("(airdrop falló — el fee payer del provider cubre las tx)");
  }

  // 3. USDC simulado (en producción: mint oficial de Circle)
  console.log("\nCreando mint USDC de demostración...");
  const mint = await createMint(connection, payer, payer.publicKey, null, DECIMALS);
  console.log("Mint USDC-demo:", mint.toBase58());

  const inquilinoAta = await createAccount(connection, payer, mint, inquilino.publicKey);
  const propietarioAta = await createAccount(connection, payer, mint, propietario.publicKey);

  const MONTO = new BN(10_000 * 10 ** DECIMALS); // anticrético de $10.000
  await mintTo(connection, payer, mint, inquilinoAta, payer, MONTO.toNumber());
  console.log("Inquilino fondeado con 10.000 USDC-demo");

  // 4. Crear + fondear escrow en UNA transacción
  const contractRef = randomBytes(32);
  const [escrow] = PublicKey.findProgramAddressSync(
    [Buffer.from("escrow"), contractRef, mint.toBuffer()],
    program.programId
  );
  const [vault] = PublicKey.findProgramAddressSync(
    [Buffer.from("vault"), escrow.toBuffer()],
    program.programId
  );

  const now = Math.floor(Date.now() / 1000);
  const endTs = now + 30; // 30 segundos para la demo — en real: 1-2 años
  const grace = 5;

  console.log("\n--- PASO 1: inquilino crea y fondea el escrow de 10.000 USDC ---");
  const createIx = await program.methods
    .createEscrow(
      Array.from(contractRef) as any,
      { anticretico: {} },
      MONTO,
      new BN(endTs),
      new BN(grace),
      { depositor: {} }, // timeout favorece al inquilino
      Array.from(randomBytes(32)) as any
    )
    .accounts({
      escrow,
      vault,
      mint,
      beneficiary: propietario.publicKey,
      arbitrator: arbitro.publicKey,
      depositor: inquilino.publicKey,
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
      depositorAta: inquilinoAta,
      depositor: inquilino.publicKey,
      tokenProgram: TOKEN_PROGRAM_ID,
    })
    .instruction();

  const tx1 = new Transaction().add(createIx).add(fundIx);
  const sig1 = await provider.sendAndConfirm(tx1, [inquilino]);
  console.log("TX:", sig1);
  console.log("Verificar: https://solscan.io/tx/" + sig1 + "?cluster=devnet");

  const vaultInfo = await getAccount(connection, vault);
  console.log("Vault del escrow:", vaultInfo.amount.toString(), "unidades — fondos BLOQUEADOS, ni el propietario ni nadie puede tocarlos");

  // 5. Propietario acepta
  console.log("\n--- PASO 2: propietario acepta los términos — escrow ACTIVO ---");
  const sig2 = await program.methods
    .acceptEscrow()
    .accounts({ escrow, party: propietario.publicKey })
    .signers([propietario])
    .rpc();
  console.log("TX:", sig2);

  // 6. Esperar vencimiento
  console.log("\n--- PASO 3: pasan los 30s del contrato + 5s de gracia (simulando 1-2 años) ---");
  await new Promise((r) => setTimeout(r, 36_000));

  // 7. TIMEOUT — el inquilino reclama solo
  console.log("\n--- PASO 4: TIMEOUT — el inquilino reclama sus 10.000 USDC SOLO, sin firma del propietario ---");
  const sig3 = await program.methods
    .claimTimeout()
    .accounts({
      escrow,
      vault,
      depositorAta: inquilinoAta,
      beneficiaryAta: propietarioAta,
      party: inquilino.publicKey,
      tokenProgram: TOKEN_PROGRAM_ID,
    })
    .signers([inquilino])
    .rpc();
  console.log("TX:", sig3);
  console.log("Verificar: https://solscan.io/tx/" + sig3 + "?cluster=devnet");

  const finalInfo = await getAccount(connection, inquilinoAta);
  console.log("\nBalance final inquilino:", Number(finalInfo.amount) / 10 ** DECIMALS, "USDC — devolución COMPLETA sin depender de la voluntad del propietario");
  console.log("\n=== DEMO COMPLETA: el anticrético sin confianza funciona ===");
}

main().catch((e) => {
  console.error("Error en demo:", e);
  process.exit(1);
});
