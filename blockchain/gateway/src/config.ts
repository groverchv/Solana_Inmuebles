import 'dotenv/config';

function required(name: string): string {
  const v = process.env[name];
  if (!v) throw new Error(`Variable de entorno requerida: ${name}`);
  return v;
}

export const config = {
  port: Number(process.env.PORT ?? 4000),
  solanaRpcUrl: process.env.SOLANA_RPC_URL ?? 'https://api.devnet.solana.com',
  databaseUrl: required('DATABASE_URL'),
  // Llave maestra para cifrar keypairs embebidos (AES-256-GCM, hex 32 bytes)
  masterKey: required('MASTER_KEY'),
  // Ruta a los keypairs del sistema (relayer fee-payer + autoridad del registry)
  relayerKeypairPath: process.env.RELAY_KEYPAIR_PATH ?? './keys/relayer.json',
  authorityKeypairPath: process.env.AUTHORITY_KEYPAIR_PATH ?? './keys/authority.json',
  usdcMint: process.env.USDC_MINT ?? '', // mint USDC devnet/mock; en mainnet: mint oficial Circle
};
