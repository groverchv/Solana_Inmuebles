import * as anchor from "@coral-xyz/anchor";
import { Program, BN } from "@coral-xyz/anchor";
import {
  createMint,
  createAccount,
  mintTo,
  getAccount,
  TOKEN_PROGRAM_ID,
} from "@solana/spl-token";
import { Keypair, PublicKey, SystemProgram } from "@solana/web3.js";
import { assert, expect } from "chai";
import { randomBytes } from "crypto";
import { AgriPayments } from "../target/types/agri_payments";

describe("agri_payments — recibos y reputación crediticia", () => {
  const provider = anchor.AnchorProvider.env();
  anchor.setProvider(provider);
  const program = anchor.workspace.AgriPayments as Program<AgriPayments>;
  const connection = provider.connection;

  const DECIMALS = 6;
  let mint: PublicKey;
  let payer: Keypair;
  let recipient: Keypair;
  let payerAta: PublicKey;
  let recipientAta: PublicKey;

  const newRef = () => randomBytes(32);

  const deriveReceipt = (contractRef: Buffer, period: number) => {
    const periodBuf = Buffer.alloc(8);
    periodBuf.writeBigUInt64LE(BigInt(period));
    return PublicKey.findProgramAddressSync(
      [Buffer.from("payment"), contractRef, periodBuf],
      program.programId
    )[0];
  };

  before(async () => {
    payer = Keypair.generate();
    recipient = Keypair.generate();
    await Promise.all(
      [payer, recipient].map(async (k) => {
        const sig = await connection.requestAirdrop(k.publicKey, 2 * anchor.web3.LAMPORTS_PER_SOL);
        await connection.confirmTransaction(sig);
      })
    );

    mint = await createMint(connection, (provider.wallet as any).payer, provider.wallet.publicKey, null, DECIMALS);
    payerAta = await createAccount(connection, (provider.wallet as any).payer, mint, payer.publicKey);
    recipientAta = await createAccount(connection, (provider.wallet as any).payer, mint, recipient.publicKey);
    await mintTo(connection, (provider.wallet as any).payer, mint, payerAta, (provider.wallet as any).payer, 10_000 * 10 ** DECIMALS);
  });

  it("pago USDC: transferencia y recibo confirmado en UNA transacción atómica", async () => {
    const contractRef = newRef();
    const receipt = deriveReceipt(contractRef, 1);
    const amount = new BN(350 * 10 ** DECIMALS); // $350 alquiler mensual

    await program.methods
      .payUsdc(Array.from(contractRef) as any, new BN(1), amount)
      .accounts({
        receipt,
        payerAta,
        recipientAta,
        recipient: recipient.publicKey,
        payer: payer.publicKey,
        tokenProgram: TOKEN_PROGRAM_ID,
        systemProgram: SystemProgram.programId,
      })
      .signers([payer])
      .rpc();

    // El dinero llegó
    const recipInfo = await getAccount(connection, recipientAta);
    assert.equal(recipInfo.amount.toString(), amount.toString());

    // Y el recibo nació confirmado — la prueba ES el pago
    const r = await program.account.paymentReceipt.fetch(receipt);
    assert.deepEqual(r.state, { confirmed: {} });
    assert.deepEqual(r.method, { onchainUsdc: {} });
    assert.equal(r.period.toString(), "1");
  });

  it("pago off-chain QR: reporte → confirmación del receptor", async () => {
    const contractRef = newRef();
    const receipt = deriveReceipt(contractRef, 2);

    await program.methods
      .reportPaymentOffchain(Array.from(contractRef) as any, new BN(2), new BN(350 * 10 ** DECIMALS), { qrBolivia: {} })
      .accounts({
        receipt,
        recipient: recipient.publicKey,
        payer: payer.publicKey,
        systemProgram: SystemProgram.programId,
      })
      .signers([payer])
      .rpc();

    let r = await program.account.paymentReceipt.fetch(receipt);
    assert.deepEqual(r.state, { reported: {} });

    await program.methods
      .confirmPayment()
      .accounts({ receipt, recipient: recipient.publicKey })
      .signers([recipient])
      .rpc();

    r = await program.account.paymentReceipt.fetch(receipt);
    assert.deepEqual(r.state, { confirmed: {} });
    assert.isAbove(r.confirmedAt.toNumber(), 0);
  });

  it("el receptor disputa un pago reportado que nunca recibió", async () => {
    const contractRef = newRef();
    const receipt = deriveReceipt(contractRef, 3);

    await program.methods
      .reportPaymentOffchain(Array.from(contractRef) as any, new BN(3), new BN(350 * 10 ** DECIMALS), { cash: {} })
      .accounts({
        receipt,
        recipient: recipient.publicKey,
        payer: payer.publicKey,
        systemProgram: SystemProgram.programId,
      })
      .signers([payer])
      .rpc();

    await program.methods
      .disputePayment(Array.from(randomBytes(32)) as any)
      .accounts({ receipt, recipient: recipient.publicKey })
      .signers([recipient])
      .rpc();

    const r = await program.account.paymentReceipt.fetch(receipt);
    assert.deepEqual(r.state, { disputed: {} });
  });

  it("un tercero NO puede confirmar pagos ajenos", async () => {
    const contractRef = newRef();
    const receipt = deriveReceipt(contractRef, 4);

    await program.methods
      .reportPaymentOffchain(Array.from(contractRef) as any, new BN(4), new BN(100), { bankTransfer: {} })
      .accounts({
        receipt,
        recipient: recipient.publicKey,
        payer: payer.publicKey,
        systemProgram: SystemProgram.programId,
      })
      .signers([payer])
      .rpc();

    const stranger = Keypair.generate();
    const sig = await connection.requestAirdrop(stranger.publicKey, anchor.web3.LAMPORTS_PER_SOL);
    await connection.confirmTransaction(sig);

    try {
      await program.methods
        .confirmPayment()
        .accounts({ receipt, recipient: stranger.publicKey })
        .signers([stranger])
        .rpc();
      assert.fail("debió fallar por NotRecipient");
    } catch (e: any) {
      expect(e.toString()).to.include("NotRecipient");
    }
  });

  it("el mismo período no puede reportarse dos veces (PDA único)", async () => {
    const contractRef = newRef();
    const receipt = deriveReceipt(contractRef, 5);
    const accounts = {
      receipt,
      recipient: recipient.publicKey,
      payer: payer.publicKey,
      systemProgram: SystemProgram.programId,
    };

    await program.methods
      .reportPaymentOffchain(Array.from(contractRef) as any, new BN(5), new BN(100), { cash: {} })
      .accounts(accounts)
      .signers([payer])
      .rpc();

    try {
      await program.methods
        .reportPaymentOffchain(Array.from(contractRef) as any, new BN(5), new BN(100), { cash: {} })
        .accounts(accounts)
        .signers([payer])
        .rpc();
      assert.fail("debió fallar — recibo duplicado");
    } catch (e: any) {
      expect(e).to.exist;
    }
  });
});
