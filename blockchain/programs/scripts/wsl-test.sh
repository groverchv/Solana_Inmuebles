#!/usr/bin/env bash
# Instala deps npm (si faltan) y corre anchor test en WSL.
set -euo pipefail

export PATH="$HOME/nodejs/bin:$HOME/.local/share/solana/install/active_release/bin:$HOME/bin:$HOME/.cargo/bin:$PATH"
SRC=/mnt/d/Solana/Autogestion-Inmobiliaria/blockchain/programs
BUILD=$HOME/agri-build

echo "== rsync fuentes =="
rsync -a --delete --exclude target --exclude node_modules --exclude test-ledger "$SRC/" "$BUILD/"
cd "$BUILD"

if [ ! -d node_modules ]; then
    echo "== npm install =="
    npm install --no-audit --no-fund 2>&1 | tail -3
fi

echo "== anchor test =="
anchor test --skip-build 2>&1 | tail -60

echo "TEST_DONE"
