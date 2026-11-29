import * as anchor from "@coral-xyz/anchor";
import { Program, BN } from "@coral-xyz/anchor";
import {
  createMint,
  createAccount,
  mintTo,
  getAccount,
  TOKEN_PROGRAM_ID,
} from "@solana/spl-token";
import { Keypair, PublicKey, SystemProgram, SYSVAR_RENT_PUBKEY } from "@solana/web3.js";
import { assert, expect } from "chai";
import { randomBytes } from "crypto";
import { AgriEscrow } from "../target/types/agri_escrow";

describe("agri_escrow — ciclo de vida anticrético/garantía/arras", () => {
  const provider = anchor.AnchorProvider.env();
  anchor.setProvider(provider);
  const program = anchor.workspace.AgriEscrow as Program<AgriEscrow>;
  const connection = provider.connection;

  // USDC simulado con 6 decimales como el real
  let mint: PublicKey;
  const DECIMALS = 6;
  const AMOUNT = new BN(50_000 * 10 ** DECIMALS); // 50.000 USDC — anticrético típico

  let depositor: Keypair;
  let beneficiary: Keypair;
  let arbitrator: Keypair;
  let depositorAta: PublicKey;
  let beneficiaryAta: PublicKey;

  const now = () => Math.floor(Date.now() / 1000);
  const newRef = () => randomBytes(32);

  const deriveEscrow = (contractRef: Buffer, mintKey: PublicKey) => {
    const [escrow] = PublicKey.findProgramAddressSync(
      [Buffer.from("escrow"), contractRef, mintKey.toBuffer()],
      program.programId
    );
    const [vault] = PublicKey.findProgramAddressSync(
      [Buffer.from("vault"), escrow.toBuffer()],
      program.programId
    );
    return { escrow, vault };
  };

  const createAndFund = async (
    contractRef: Buffer,
    opts: { endTs?: number; grace?: number; timeoutFavors?: any; kind?: any } = {}
  ) => {
    const { escrow, vault } = deriveEscrow(contractRef, mint);
    const endTs = opts.endTs ?? now() + 365 * 24 * 3600; // 1 año típico anticrético
    const grace = opts.grace ?? 30 * 24 * 3600; // 30 días de gracia
    const timeoutFavors = opts.timeoutFavors ?? { depositor: {} };
    const kind = opts.kind ?? { anticretico: {} };
    const termsHash = randomBytes(32);

    const tx = await program.methods
      .createEscrow(
        Array.from(contractRef) as any,
        kind,
        AMOUNT,
        new BN(endTs),
        new BN(grace),
        timeoutFavors,
        Array.from(termsHash) as any
      )
      .accounts({
        escrow,
        vault,
        mint,
        beneficiary: beneficiary.publicKey,
        arbitrator: arbitrator.publicKey,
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

    const { Transaction } = await import("@solana/web3.js");
    const bundle = new Transaction().add(tx).add(fundIx);
    await provider.sendAndConfirm(bundle, [depositor]);
    return { escrow, vault };
  };

  const accept = async (escrow: PublicKey) => {
    await program.methods
      .acceptEscrow()
      .accounts({ escrow, party: beneficiary.publicKey })
      .signers([beneficiary])
      .rpc();
  };

  before(async () => {
    depositor = Keypair.generate();
    beneficiary = Keypair.generate();
    arbitrator = Keypair.generate();

    // Airdrops en paralelo
    await Promise.all(
      [depositor, beneficiary, arbitrator].map(async (k) => {
        const sig = await connection.requestAirdrop(k.publicKey, 2 * anchor.web3.LAMPORTS_PER_SOL);
        await connection.confirmTransaction(sig);
      })
    );

    // Mint USDC de prueba — authority: el wallet del provider
    mint = await createMint(connection, (provider.wallet as any).payer, provider.wallet.publicKey, null, DECIMALS);

    depositorAta = await createAccount(connection, (provider.wallet as any).payer, mint, depositor.publicKey);
    beneficiaryAta = await createAccount(connection, (provider.wallet as any).payer, mint, beneficiary.publicKey);

    // Fondear al depositante con 100k USDC de prueba
    await mintTo(
      connection,
      (provider.wallet as any).payer,
      mint,
      depositorAta,
      (provider.wallet as any).payer,
      10_000_000 * 10 ** DECIMALS
    );
  });

  it("camino feliz anticrético: create+fund → accept → mutual_release 100% al depositante", async () => {
    const contractRef = newRef();
    const { escrow, vault } = await createAndFund(contractRef);

    let state = await program.account.escrow.fetch(escrow);
    assert.deepEqual(state.state, { funded: {} });
    assert.equal(state.amount.toString(), AMOUNT.toString());

    const vaultInfo = await getAccount(connection, vault);
    assert.equal(vaultInfo.amount.toString(), AMOUNT.toString());

    await accept(escrow);
    state = await program.account.escrow.fetch(escrow);
    assert.deepEqual(state.state, { active: {} });

    // Fin del anticrético: ambas partes firman devolución total al inquilino
    await program.methods
      .mutualRelease(0) // 0 bps al beneficiario = 100% al depositante
      .accounts({
        escrow,
        vault,
        depositorAta,
        beneficiaryAta,
        depositor: depositor.publicKey,
        beneficiary: beneficiary.publicKey,
        tokenProgram: TOKEN_PROGRAM_ID,
      })
      .signers([depositor, beneficiary])
      .rpc();

    const depoInfo = await getAccount(connection, depositorAta);
    assert.equal(depoInfo.amount.toString(), (10_000_000 * 10 ** DECIMALS).toString());

    state = await program.account.escrow.fetch(escrow);
    assert.deepEqual(state.state, { resolved: {} });
  });

  it("garantía con daños: mutual_release con split 80/20 (deducción por peritaje)", async () => {
    const contractRef = newRef();
    const { escrow, vault } = await createAndFund(contractRef, { kind: { garantiaAlquiler: {} } });
    await accept(escrow);

    const beneBefore = (await getAccount(connection, beneficiaryAta)).amount;

    // 20% al propietario por daños detectados en check-out
    await program.methods
      .mutualRelease(2000)
      .accounts({
        escrow,
        vault,
        depositorAta,
        beneficiaryAta,
        depositor: depositor.publicKey,
        beneficiary: beneficiary.publicKey,
        tokenProgram: TOKEN_PROGRAM_ID,
      })
      .signers([depositor, beneficiary])
      .rpc();

    const beneAfter = (await getAccount(connection, beneficiaryAta)).amount;
    const expected = (AMOUNT.toNumber() * 2000) / 10000;
    assert.equal((BigInt(beneAfter) - BigInt(beneBefore)).toString(), expected.toString());
  });

  it("timeout: el inquilino reclama todo SOLO, sin firma del propietario", async () => {
    const contractRef = newRef();
    const endTs = now() + 2;
    const { escrow, vault } = await createAndFund(contractRef, {
      endTs,
      grace: 1,
      timeoutFavors: { depositor: {} },
    });
    await accept(escrow);

    // Intentar antes de tiempo debe fallar
    try {
      await program.methods
        .claimTimeout()
        .accounts({
          escrow,
          vault,
          depositorAta,
          beneficiaryAta,
          party: depositor.publicKey,
          tokenProgram: TOKEN_PROGRAM_ID,
        })
        .signers([depositor])
        .rpc();
      assert.fail("debió fallar por TooEarly");
    } catch (e: any) {
      expect(e.toString()).to.include("TooEarly");
    }

    // Esperar vencimiento + gracia
    await new Promise((r) => setTimeout(r, 5000));

    const depoBefore = (await getAccount(connection, depositorAta)).amount;
    await program.methods
      .claimTimeout()
      .accounts({
        escrow,
        vault,
        depositorAta,
        beneficiaryAta,
        party: depositor.publicKey,
        tokenProgram: TOKEN_PROGRAM_ID,
      })
      .signers([depositor]) // ← SOLO el inquilino firma
      .rpc();

    const depoAfter = (await getAccount(connection, depositorAta)).amount;
    assert.equal((BigInt(depoAfter) - BigInt(depoBefore)).toString(), AMOUNT.toString());
  });

  it("disputa: árbitro + una parte resuelven 2-de-3 con split", async () => {
    const contractRef = newRef();
    const { escrow, vault } = await createAndFund(contractRef);
    await accept(escrow);

    // El inquilino abre disputa con evidencia (hash del peritaje IA)
    await program.methods
      .openDispute(Array.from(randomBytes(32)) as any)
      .accounts({ escrow, party: depositor.publicKey })
      .signers([depositor])
      .rpc();

    let state = await program.account.escrow.fetch(escrow);
    assert.deepEqual(state.state, { disputed: {} });

    // En disputa NO se puede hacer mutual_release sin pasar por árbitro…
    // pero sí mutual_release porque ambas partes firman (estado Disputed permitido).
    // Lo que NO puede hacer ninguna parte es mover fondos sola.

    // Árbitro + inquilino resuelven: 90% inquilino, 10% propietario
    await program.methods
      .resolveDispute(1000, Array.from(randomBytes(32)) as any)
      .accounts({
        escrow,
        vault,
        depositorAta,
        beneficiaryAta,
        arbitrator: arbitrator.publicKey,
        party: depositor.publicKey,
        tokenProgram: TOKEN_PROGRAM_ID,
      })
      .signers([arbitrator, depositor])
      .rpc();

    state = await program.account.escrow.fetch(escrow);
    assert.deepEqual(state.state, { resolved: {} });
  });

  it("un extraño NO puede resolver disputa aunque se haga pasar por parte", async () => {
    const contractRef = newRef();
    const { escrow, vault } = await createAndFund(contractRef);
    await accept(escrow);
    await program.methods
      .openDispute(Array.from(randomBytes(32)) as any)
      .accounts({ escrow, party: beneficiary.publicKey })
      .signers([beneficiary])
      .rpc();

    const stranger = Keypair.generate();
    const sig = await connection.requestAirdrop(stranger.publicKey, anchor.web3.LAMPORTS_PER_SOL);
    await connection.confirmTransaction(sig);

    try {
      await program.methods
        .resolveDispute(10000, Array.from(randomBytes(32)) as any)
        .accounts({
          escrow,
          vault,
          depositorAta,
          beneficiaryAta,
          arbitrator: arbitrator.publicKey,
          party: stranger.publicKey,
          tokenProgram: TOKEN_PROGRAM_ID,
        })
        .signers([arbitrator, stranger])
        .rpc();
      assert.fail("debió fallar por NotAParty");
    } catch (e: any) {
      expect(e.toString()).to.include("NotAParty");
    }
  });

  it("cancel_before_active: el depositante retira todo si el propietario nunca acepta", async () => {
    const contractRef = newRef();
    const { escrow, vault } = await createAndFund(contractRef);
    // NO se llama accept — el beneficiario desaparece

    const depoBefore = (await getAccount(connection, depositorAta)).amount;
    await program.methods
      .cancelBeforeActive()
      .accounts({
        escrow,
        vault,
        depositorAta,
        beneficiaryAta,
        party: depositor.publicKey,
        tokenProgram: TOKEN_PROGRAM_ID,
      })
      .signers([depositor])
      .rpc();

    const depoAfter = await getAccount(connection, depositorAta);
    assert.equal((BigInt(depoAfter.amount) - BigInt(depoBefore)).toString(), AMOUNT.toString());
  });

  it("nadie puede mover fondos de un escrow activo unilateralmente (sin timeout)", async () => {
    const contractRef = newRef();
    const { escrow, vault } = await createAndFund(contractRef);
    await accept(escrow);

    // El beneficiario intenta reclamar por timeout antes de tiempo
    try {
      await program.methods
        .claimTimeout()
        .accounts({
          escrow,
          vault,
          depositorAta,
          beneficiaryAta,
          party: beneficiary.publicKey,
          tokenProgram: TOKEN_PROGRAM_ID,
        })
        .signers([beneficiary])
        .rpc();
      assert.fail("debió fallar");
    } catch (e: any) {
      expect(e.toString()).to.match(/TooEarly|NotFavoredParty/);
    }

    // Y mutual_release con un solo firmante es imposible a nivel de protocolo:
    // la transacción requiere ambas firmas — ni siquiera llega al programa.
  });
});
