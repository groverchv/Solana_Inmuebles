#!/usr/bin/env bash
# ─────────────────────────────────────────────────────────────────────────────
# subir.sh — Sube el código al EC2 desde Windows (Git Bash) con rsync.
#
# Uso:
#   bash deploy/aws/subir.sh <ip-o-dominio> [ruta-a-llave.pem]
#
# Ejemplo:
#   bash deploy/aws/subir.sh 54.1.2.3 ~/Descargas/mi-llave.pem
# ─────────────────────────────────────────────────────────────────────────────
set -euo pipefail

HOST="${1:?Pasa la IP o dominio del EC2}"
KEY="${2:-}"
KEYARG=""
[ -n "$KEY" ] && KEYARG="-i $KEY"

cd "$(dirname "$0")/../.."   # raíz del repo Autogestion-Inmobiliaria

echo "Subiendo código a ubuntu@$HOST:/opt/inmobiliaria …"
ssh $KEYARG -o StrictHostKeyChecking=no ubuntu@"$HOST" "sudo mkdir -p /opt/inmobiliaria && sudo chown ubuntu:ubuntu /opt/inmobiliaria"

rsync -az --info=progress2 -e "ssh $KEYARG -o StrictHostKeyChecking=no" \
  --exclude 'node_modules' \
  --exclude 'venv' \
  --exclude '__pycache__' \
  --exclude 'dist' \
  --exclude '.git' \
  --exclude 'media/voz' \
  Backend Frontend blockchain deploy \
  ubuntu@"$HOST":/opt/inmobiliaria/

echo ""
echo "Código subido. Ahora entra al servidor y ejecuta el bootstrap:"
echo "  ssh $KEYARG ubuntu@$HOST"
echo "  cd /opt/inmobiliaria && sudo bash deploy/aws/bootstrap.sh $HOST"
echo ""
echo "IMPORTANTE: copia también los .env con secretos (no se suben por seguridad):"
echo "  scp $KEYARG Backend/.env ubuntu@$HOST:/opt/inmobiliaria/Backend/.env"
echo "  scp $KEYARG blockchain/gateway/.env ubuntu@$HOST:/opt/inmobiliaria/blockchain/gateway/.env"
echo "  (edita Backend/.env en el servidor: DEBUG=False, ALLOWED_HOSTS, ver env.production.example)"
