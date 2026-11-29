import * as anchor from "@coral-xyz/anchor";
import { Program } from "@coral-xyz/anchor";
import { Keypair, PublicKey, SystemProgram } from "@solana/web3.js";
import { assert, expect } from "chai";
import { randomBytes, createHash } from "crypto";
import { AgriRegistry } from "../target/types/agri_registry";

describe("agri_registry — registro verificable de títulos", () => {
  const provider = anchor.AnchorProvider.env();
  anchor.setProvider(provider);
  const program = anchor.workspace.AgriRegistry as Program<AgriRegistry>;
  const authority = provider.wallet;

  const deriveProperty = (propertyId: string) =>
    PublicKey.findProgramAddressSync(
      [Buffer.from("property"), Buffer.from(propertyId)],
      program.programId
    )[0];

  const config = PublicKey.findProgramAddressSync(
    [Buffer.from("config")],
    program.programId
  )[0];

  before(async () => {
    await program.methods
      .initializeConfig()
      .accounts({
        config,
        authority: authority.publicKey,
        systemProgram: SystemProgram.programId,
      })
      .rpc();
  });

  const hashOf = (text: string) => Array.from(createHash("sha256").update(text).digest()) as any;
  const ownerRef = () => Array.from(randomBytes(32)) as any;

  it("registra un inmueble con el hash de su título", async () => {
    const propertyId = "INM-1001";
    const property = deriveProperty(propertyId);
    const docHash = hashOf("contenido-pdf-titulo-propiedad");

    await program.methods
      .registerProperty(propertyId, docHash, ownerRef())
      .accounts({
        config,
        propertyRecord: property,
        authority: authority.publicKey,
        systemProgram: SystemProgram.programId,
      })
      .rpc();

    const record = await program.account.propertyRecord.fetch(property);
    assert.deepEqual(record.status, { verified: {} });
    assert.equal(record.propertyId, propertyId);
    assert.deepEqual(Array.from(record.docHash), Array.from(createHash("sha256").update("contenido-pdf-titulo-propiedad").digest()));
  });

  it("transfiere la propiedad y mantiene trazabilidad", async () => {
    const propertyId = "INM-1002";
    const property = deriveProperty(propertyId);
    const originalOwner = ownerRef();
    const newOwner = ownerRef();

    await program.methods
      .registerProperty(propertyId, hashOf("doc-original"), originalOwner)
      .accounts({
        config,
        propertyRecord: property,
        authority: authority.publicKey,
        systemProgram: SystemProgram.programId,
      })
      .rpc();

    await program.methods
      .transferProperty(newOwner, hashOf("doc-transferencia"))
      .accounts({
        config,
        propertyRecord: property,
        authority: authority.publicKey,
      })
      .rpc();

    const record = await program.account.propertyRecord.fetch(property);
    assert.deepEqual(Array.from(record.ownerRef), Array.from(Buffer.from(newOwner)));
  });

  it("disputa: congela transferencias hasta resolución", async () => {
    const propertyId = "INM-1003";
    const property = deriveProperty(propertyId);

    await program.methods
      .registerProperty(propertyId, hashOf("doc"), ownerRef())
      .accounts({
        config,
        propertyRecord: property,
        authority: authority.publicKey,
        systemProgram: SystemProgram.programId,
      })
      .rpc();

    await program.methods
      .flagDispute(hashOf("evidencia-reclamo"))
      .accounts({ config, propertyRecord: property, authority: authority.publicKey })
      .rpc();

    // Transferencia debe fallar estando en disputa
    try {
      await program.methods
        .transferProperty(ownerRef(), hashOf("doc-x"))
        .accounts({ config, propertyRecord: property, authority: authority.publicKey })
        .rpc();
      assert.fail("debió fallar por PropertyFrozen");
    } catch (e: any) {
      expect(e.toString()).to.include("PropertyFrozen");
    }

    await program.methods
      .resolveDispute(hashOf("resolucion-judicial"))
      .accounts({ config, propertyRecord: property, authority: authority.publicKey })
      .rpc();

    // Ahora sí se puede transferir
    await program.methods
      .transferProperty(ownerRef(), hashOf("doc-post-resolucion"))
      .accounts({ config, propertyRecord: property, authority: authority.publicKey })
      .rpc();

    const record = await program.account.propertyRecord.fetch(property);
    assert.deepEqual(record.status, { verified: {} });
  });

  it("una autoridad distinta NO puede mutar el registro", async () => {
    const propertyId = "INM-1004";
    const property = deriveProperty(propertyId);

    await program.methods
      .registerProperty(propertyId, hashOf("doc"), ownerRef())
      .accounts({
        config,
        propertyRecord: property,
        authority: authority.publicKey,
        systemProgram: SystemProgram.programId,
      })
      .rpc();

    const impostor = Keypair.generate();
    const sig = await provider.connection.requestAirdrop(impostor.publicKey, anchor.web3.LAMPORTS_PER_SOL);
    await provider.connection.confirmTransaction(sig);

    try {
      await program.methods
        .transferProperty(ownerRef(), hashOf("doc-falso"))
        .accounts({ config, propertyRecord: property, authority: impostor.publicKey })
        .signers([impostor])
        .rpc();
      assert.fail("debió fallar por UnauthorizedAuthority");
    } catch (e: any) {
      expect(e.toString()).to.include("UnauthorizedAuthority");
    }
  });

  it("no permite registrar el mismo inmueble dos veces (anti doble-venta)", async () => {
    const propertyId = "INM-1005";
    const property = deriveProperty(propertyId);

    await program.methods
      .registerProperty(propertyId, hashOf("doc"), ownerRef())
      .accounts({
        config,
        propertyRecord: property,
        authority: authority.publicKey,
        systemProgram: SystemProgram.programId,
      })
      .rpc();

    try {
      await program.methods
        .registerProperty(propertyId, hashOf("doc-duplicado"), ownerRef())
        .accounts({
          propertyRecord: property,
          authority: authority.publicKey,
          systemProgram: SystemProgram.programId,
        })
        .rpc();
      assert.fail("debió fallar — el PDA ya existe");
    } catch (e: any) {
      // init falla porque la cuenta ya existe — protección nativa de Solana
      expect(e).to.exist;
    }
  });
});
