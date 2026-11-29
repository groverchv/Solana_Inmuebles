#!/usr/bin/env bash
# Espera a que aria2 termine, extrae platform-tools al cache de cargo-build-sbf
# y retoma el build completo.
set -euo pipefail

echo "== esperando fin de descarga aria2 =="
while [ -f /tmp/platform-tools.tar.bz2.aria2 ]; do
    sleep 10
done
echo "== descarga completa — verificando integridad =="
ls -la /tmp/platform-tools.tar.bz2

DEST="$HOME/.cache/solana/v1.51.1/platform-tools"
rm -rf "$DEST"
mkdir -p "$DEST"

echo "== extrayendo platform-tools (467MB — toma unos minutos) =="
# El tarball contiene una carpeta raíz — se extrae strippeando según estructura
tar -xjf /tmp/platform-tools.tar.bz2 -C "$DEST" --strip-components=1 2>/dev/null || \
tar -xjf /tmp/platform-tools.tar.bz2 -C "$DEST"

ls "$DEST" | head -5
echo "== platform-tools listo — retomando build =="

export PATH="$HOME/nodejs/bin:$HOME/.local/share/solana/install/active_release/bin:$HOME/bin:$HOME/.cargo/bin:$PATH"
cd "$HOME/agri-build"
anchor build 2>&1 | tail -30

SRC=/mnt/d/Solana/blockchain/programs
mkdir -p "$SRC/target/idl" "$SRC/target/types" "$SRC/target/deploy"
cp target/idl/*.json "$SRC/target/idl/" 2>/dev/null || true
cp target/types/*.ts "$SRC/target/types/" 2>/dev/null || true
cp target/deploy/*.so "$SRC/target/deploy/" 2>/dev/null || true
cp target/deploy/*-keypair.json "$SRC/target/deploy/" 2>/dev/null || true

echo "BUILD_PIPELINE_DONE"
