#!/usr/bin/env bash
# Setup de wallet devnet + airdrop + deploy de los 3 programas.
# Uso: bash scripts/setup-devnet.sh
set -euo pipefail

export PATH="$HOME/.local/share/solana/install/active_release/bin:$HOME/bin:$HOME/.cargo/bin:$PATH"

echo "== Configurando cluster devnet =="
solana config set --url https://api.devnet.solana.com

if [ ! -f ~/.config/solana/id.json ]; then
    echo "== Generando keypair de deploy =="
    solana-keygen new --outfile ~/.config/solana/id.json --no-bip39-passphrase
fi

echo "== Address de deploy =="
solana address

echo "== Airdrop 2 SOL devnet =="
solana airdrop 2 || echo "(airdrop falló — usar faucet web https://faucet.solana.com si persiste)"

solana balance

echo "== Build de programas =="
cd "$(dirname "$0")/.."
anchor keys sync
anchor build

echo "== Deploy a devnet =="
anchor deploy --provider.cluster devnet

echo "== Program IDs desplegados =="
for p in agri-registry agri-escrow agri-payments; do
    keypair="target/deploy/$(echo $p | tr '-' '_')-keypair.json"
    if [ -f "$keypair" ]; then
        echo "$p: $(solana-keygen pubkey "$keypair")"
    fi
done
echo ""
echo "Verificar en: https://solscan.io/?cluster=devnet"
