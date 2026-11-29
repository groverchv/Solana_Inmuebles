#!/usr/bin/env bash
# Build completo en filesystem nativo WSL (rápido) y sync de artefactos de vuelta.
set -euo pipefail

export PATH="$HOME/.local/share/solana/install/active_release/bin:$HOME/bin:$HOME/.cargo/bin:$PATH"
SRC=/mnt/d/Solana/blockchain/programs
BUILD=$HOME/agri-build

echo "== rsync fuentes → WSL nativo =="
mkdir -p "$BUILD"
rsync -a --delete --exclude target --exclude node_modules --exclude test-ledger "$SRC/" "$BUILD/"

cd "$BUILD"

echo "== generando keypairs de programas si faltan =="
mkdir -p target/deploy
for p in agri_registry agri_escrow agri_payments; do
  if [ ! -f "target/deploy/$p-keypair.json" ]; then
    solana-keygen new --outfile "target/deploy/$p-keypair.json" --no-bip39-passphrase --silent --force
  fi
done

REG=$(solana-keygen pubkey target/deploy/agri_registry-keypair.json)
ESC=$(solana-keygen pubkey target/deploy/agri_escrow-keypair.json)
PAY=$(solana-keygen pubkey target/deploy/agri_payments-keypair.json)
echo "agri_registry: $REG"
echo "agri_escrow:  $ESC"
echo "agri_payments: $PAY"

echo "== sincronizando declare_id! y Anchor.toml =="
sed -i "s|declare_id!(\"[A-Za-z0-9]*\")|declare_id!(\"$REG\")|" programs/agri-registry/src/lib.rs
sed -i "s|declare_id!(\"[A-Za-z0-9]*\")|declare_id!(\"$ESC\")|" programs/agri-escrow/src/lib.rs
sed -i "s|declare_id!(\"[A-Za-z0-9]*\")|declare_id!(\"$PAY\")|" programs/agri-payments/src/lib.rs
sed -i "s|^agri_registry = \".*\"|agri_registry = \"$REG\"|" Anchor.toml
sed -i "s|^agri_escrow = \".*\"|agri_escrow = \"$ESC\"|" Anchor.toml
sed -i "s|^agri_payments = \".*\"|agri_payments = \"$PAY\"|" Anchor.toml

echo "== propagando IDs de vuelta a D: =="
cp programs/agri-registry/src/lib.rs "$SRC/programs/agri-registry/src/lib.rs"
cp programs/agri-escrow/src/lib.rs "$SRC/programs/agri-escrow/src/lib.rs"
cp programs/agri-payments/src/lib.rs "$SRC/programs/agri-payments/src/lib.rs"
cp Anchor.toml "$SRC/Anchor.toml"
mkdir -p "$SRC/target/deploy"
cp target/deploy/*-keypair.json "$SRC/target/deploy/" 2>/dev/null || true

echo "== anchor build (primera vez descarga/compila deps — paciencia) =="
anchor build 2>&1 | tail -25

echo "== sync artefactos de vuelta a D: =="
mkdir -p "$SRC/target/idl" "$SRC/target/types" "$SRC/target/deploy"
cp target/idl/*.json "$SRC/target/idl/" 2>/dev/null || true
cp target/types/*.ts "$SRC/target/types/" 2>/dev/null || true
cp target/deploy/*.so "$SRC/target/deploy/" 2>/dev/null || true

echo "BUILD_DONE"
