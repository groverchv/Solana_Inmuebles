#!/bin/bash
# Deploy de los 3 programas a devnet + verificación
export PATH="$HOME/bin:$HOME/.local/share/solana/install/active_release/bin:$HOME/.cargo/bin:$PATH"
cd ~/agri-build

echo "== configurando devnet =="
solana config set --url https://api.devnet.solana.com > /dev/null
solana config set --keypair ~/.config/solana/id.json > /dev/null

echo "== balance actual =="
BAL=$(solana balance | awk '{print $1}')
echo "balance: $BAL SOL"
if (( $(echo "$BAL < 1.5" | bc -l) )); then
  echo "== solicitando airdrop =="
  solana airdrop 2 || solana airdrop 1
  sleep 5
  solana balance
fi

echo "== deploy agri-registry =="
solana program deploy target/deploy/agri_registry.so 2>&1 | tail -3
echo "== deploy agri-escrow =="
solana program deploy target/deploy/agri_escrow.so 2>&1 | tail -3
echo "== deploy agri-payments =="
solana program deploy target/deploy/agri_payments.so 2>&1 | tail -3

echo "== programas desplegados =="
solana program show --programs 2>&1 | head -10
