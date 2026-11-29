#!/usr/bin/env bash
# ─────────────────────────────────────────────────────────────────────────────
# construir-y-subir.sh — Compila el frontend EN TU PC (el t3.micro no tiene RAM
# para hacerlo) y sube todo al EC2, incluido el dist/ precompilado.
#
# Uso (Git Bash en Windows):
#   bash deploy/aws/construir-y-subir.sh <ip-o-dominio> [ruta-a-llave.pem]
# ─────────────────────────────────────────────────────────────────────────────
set -euo pipefail

HOST="${1:?Pasa la IP o dominio del EC2}"
KEY="${2:-}"
KEYARG=""
[ -n "$KEY" ] && KEYARG="-i $KEY"

cd "$(dirname "$0")/../.."   # raíz del repo

echo "═══ [1/3] Build del frontend en local (apuntando a http://$HOST) ═══"
cd Frontend
POLLAR_KEY=$(grep '^VITE_POLLAR_KEY' .env 2>/dev/null | cut -d= -f2 || true)
cat > .env.production <<EOF
VITE_API_URL=http://$HOST/api
VITE_POLLAR_KEY=$POLLAR_KEY
EOF
npm run build
echo "build listo en Frontend/dist"
cd ..

echo "═══ [2/3] Subiendo código + dist a ubuntu@$HOST ═══"
ssh $KEYARG -o StrictHostKeyChecking=no ubuntu@"$HOST" "sudo mkdir -p /opt/inmobiliaria && sudo chown ubuntu:ubuntu /opt/inmobiliaria"

rsync -az --info=progress2 -e "ssh $KEYARG -o StrictHostKeyChecking=no" \
  --exclude 'node_modules' \
  --exclude 'venv' \
  --exclude '__pycache__' \
  --exclude '.git' \
  Backend Frontend blockchain deploy \
  ubuntu@"$HOST":/opt/inmobiliaria/

echo "═══ [3/3] Recordatorios ═══"
echo ""
echo "1. Copia los secretos (solo la primera vez):"
echo "   scp $KEYARG Backend/.env ubuntu@$HOST:/opt/inmobiliaria/Backend/.env"
echo "   scp $KEYARG blockchain/gateway/.env ubuntu@$HOST:/opt/inmobiliaria/blockchain/gateway/.env"
echo ""
echo "2. En el servidor, edita Backend/.env para producción:"
echo "   DEBUG=False / ALLOWED_HOSTS=$HOST,localhost / CORS_ALLOW_ALL_ORIGINS=False / CORS_ALLOWED_ORIGINS=http://$HOST"
echo ""
echo "3. Ejecuta el bootstrap:"
echo "   ssh $KEYARG ubuntu@$HOST"
echo "   cd /opt/inmobiliaria && sudo bash deploy/aws/bootstrap.sh $HOST"
