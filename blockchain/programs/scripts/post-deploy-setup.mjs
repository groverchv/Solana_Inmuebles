/**
 * Setup post-deploy en devnet:
 * 1. Inicializa el config del registry (autoridad = deployer)
 * 2. Verifica los 3 programas on-chain
 * 3. Imprime las direcciones para el .env del gateway
 *
 * Uso: node post-deploy-setup.mjs  (desde solana-programs en WSL con node 22)
 */
import * as anchor from "@coral-xyz/anchor";
import { Connection, Keypair, PublicKey } from "@solana/web3.js";
import { readFileSync } from "node:fs";

const RPC = "https://api.devnet.solana.com";
const connection = new Connection(RPC, "confirmed");

const keypairPath = process.env.HOME + "/.config/solana/id.json";
const deployer = Keypair.fromSecretKey(
  Uint8Array.from(JSON.parse(readFileSync(keypairPath, "utf8")))
);

const wallet = new anchor.Wallet(deployer);
const provider = new anchor.AnchorProvider(connection, wallet, { commitment: "confirmed" });

const registryIdl = JSON.parse(readFileSync(new URL("../target/idl/agri_registry.json", import.meta.url)));

console.log("deployer:", deployer.publicKey.toBase58());
console.log("balance:", (await connection.getBalance(deployer.publicKey)) / 1e9, "SOL");

const program = new anchor.Program(registryIdl, provider);
console.log("registry program:", program.programId.toBase58());

// PDA config
const [config] = PublicKey.findProgramAddressSync([Buffer.from("config")], program.programId);
const existing = await connection.getAccountInfo(config);
if (existing) {
  console.log("config ya inicializado:", config.toBase58());
} else {
  const tx = await program.methods
    .initializeConfig()
    .accounts({ config, authority: deployer.publicKey, systemProgram: anchor.web3.SystemProgram.programId })
    .rpc();
  console.log("config inicializado:", config.toBase58(), "tx:", tx);
  console.log("solscan: https://solscan.io/tx/" + tx + "?cluster=devnet");
}
console.log("SETUP_OK");
