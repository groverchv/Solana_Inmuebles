#!/usr/bin/env bash
# ─────────────────────────────────────────────────────────────────────────────
# bootstrap.sh — Aprovisiona un EC2 Ubuntu 24.04 con TODA la plataforma:
#   nginx (:80) → frontend estático + proxy /api/ → Django + /gateway/ → Node
#   solana-test-validator interno con los 3 programas Anchor precargados
#
# Uso (dentro del EC2, como root o con sudo):
#   sudo bash deploy/aws/bootstrap.sh tudominio.duckdns.org
# Si no tienes dominio, usa la IP pública: sudo bash deploy/aws/bootstrap.sh 54.1.2.3
# ─────────────────────────────────────────────────────────────────────────────
set -euo pipefail

DOMINIO="${1:?Pasa el dominio o IP pública: bash bootstrap.sh miapp.duckdns.org}"
APP_ROOT="/opt/inmobiliaria"
PUERTO_BACKEND=8001
PUERTO_GATEWAY=4000
PUERTO_RPC=8899

echo "═══ [0/8] Swap 2GB (obligatorio con 1GB RAM en t3.micro) ═══"
if [ ! -f /swapfile ]; then
  fallocate -l 2G /swapfile
  chmod 600 /swapfile
  mkswap /swapfile >/dev/null
  swapon /swapfile
  echo '/swapfile none swap sw 0 0' >> /etc/fstab
fi
free -h | grep -i swap

echo "═══ [1/8] Paquetes del sistema ═══"
apt-get update -qq
apt-get install -y -qq nginx python3.12-venv python3-dev build-essential curl rsync unzip ca-certificates gnupg

# Node 22 (NodeSource)
if ! command -v node >/dev/null || [ "$(node -v | cut -d. -f1 | tr -d v)" -lt 20 ]; then
  curl -fsSL https://deb.nodesource.com/setup_22.x | bash - >/dev/null
  apt-get install -y -qq nodejs
fi
echo "node $(node -v) / python $(python3.12 --version 2>&1 | awk '{print $2}')"

echo "═══ [2/8] Solana CLI (test-validator) ═══"
export SOLANA_BIN="/opt/solana-release/bin"
if [ ! -x "$SOLANA_BIN/solana-test-validator" ]; then
  mkdir -p /opt/solana-release
  cd /tmp
  curl -sSfL -o solana.tar.bz2 "https://github.com/anza-xyz/agave/releases/download/v2.3.13/solana-release-x86_64-unknown-linux-gnu.tar.bz2"
  tar -xjf solana.tar.bz2 -C /opt/solana-release --strip-components=1
  rm solana.tar.bz2
fi
ln -sf "$SOLANA_BIN/solana" /usr/local/bin/solana 2>/dev/null || true
echo "solana-test-validator listo"

echo "═══ [3/8] Backend Django ═══"
cd "$APP_ROOT/Backend"
if [ ! -d venv ]; then python3.12 -m venv venv; fi
./venv/bin/pip install -q --upgrade pip
./venv/bin/pip install -q -r requirements.txt waitress truststore
# .env de producción: si no existe, se crea desde el ejemplo — DEBES editarlo
if [ ! -f .env ]; then
  cp "$APP_ROOT/deploy/aws/env.production.example" .env
  sed -i "s/__DOMINIO__/$DOMINIO/g" .env
  echo "⚠️  Backend/.env creado desde ejemplo — revisa las credenciales"
fi

echo "═══ [4/8] Gateway Solana (Node) ═══"
cd "$APP_ROOT/blockchain/gateway"
npm install --silent --no-audit --no-fund
[ -f .env ] || echo "⚠️  blockchain/gateway/.env no existe — cópialo con tus keys (ver README)"
# El RPC apunta al validador local del propio servidor
grep -q "SOLANA_RPC_URL" .env 2>/dev/null && sed -i "s|^SOLANA_RPC_URL=.*|SOLANA_RPC_URL=http://127.0.0.1:$PUERTO_RPC|" .env || true

echo "═══ [5/8] Frontend React ═══"
# En t3.micro (1GB) el build NO se compila aquí — se sube ya compilado desde la PC
# (construir-y-subir.sh genera Frontend/dist localmente y rsync lo trae)
if [ ! -f "$APP_ROOT/Frontend/dist/index.html" ]; then
  echo "ERROR: no existe Frontend/dist/index.html — corre construir-y-subir.sh desde tu PC primero"
  exit 1
fi
echo "dist/ precompilado encontrado — ok"

echo "═══ [6/8] Servicios systemd ═══"
# ── Validador Solana con los 3 programas precargados ──
cat > /etc/systemd/system/inmo-validator.service <<EOF
[Unit]
Description=Solana test validator (programas inmobiliaria)
After=network.target

[Service]
Type=simple
WorkingDirectory=/opt/inmobiliaria/deploy/aws/chain
ExecStart=$SOLANA_BIN/solana-test-validator \\
  --rpc-port $PUERTO_RPC --faucet-port 9900 \\
  --bpf-program 8yVqUCdVfgvbnm34u8RAz3UQ3F7KpFdroVqaEhJgAV2h agri_registry.so \\
  --bpf-program 5FkW1ewktdU8kobvFeHjjerBNTct1NRsqguP27FDTsvz agri_escrow.so \\
  --bpf-program GNUk7Tkk2cYwkAtdiQXvKtjZ1aL8KRRV3HM4mXox3tu7 agri_payments.so \\
  --reset --quiet
Restart=always
RestartSec=5
LimitNOFILE=1000000

[Install]
WantedBy=multi-user.target
EOF

# ── Backend Django (waitress) ──
cat > /etc/systemd/system/inmo-backend.service <<EOF
[Unit]
Description=Django inmobiliaria (waitress)
After=network.target

[Service]
Type=simple
WorkingDirectory=$APP_ROOT/Backend
ExecStart=$APP_ROOT/Backend/venv/bin/python -m waitress --listen=127.0.0.1:$PUERTO_BACKEND --threads=4 config.wsgi:application
Restart=always
RestartSec=5
Environment=PYTHONUNBUFFERED=1

[Install]
WantedBy=multi-user.target
EOF

# ── Gateway Node ──
cat > /etc/systemd/system/inmo-gateway.service <<EOF
[Unit]
Description=Solana gateway API
After=inmo-validator.service

[Service]
Type=simple
WorkingDirectory=$APP_ROOT/blockchain/gateway
Environment=NODE_OPTIONS=--max-old-space-size=256
ExecStart=/usr/bin/npm start
Restart=always
RestartSec=5

[Install]
WantedBy=multi-user.target
EOF

systemctl daemon-reload
systemctl enable --now inmo-validator inmo-backend inmo-gateway

echo "═══ [7/8] Inicialización de la cadena demo (USDC + wallets) ═══"
echo "Esperando al validador…"
for i in $(seq 1 30); do
  curl -s "http://127.0.0.1:$PUERTO_RPC" -X POST -H 'Content-Type: application/json' \
    -d '{"jsonrpc":"2.0","id":1,"method":"getHealth"}' | grep -q ok && break
  sleep 2
done
cd "$APP_ROOT/blockchain/gateway"
npx tsx scripts/demo-setup.ts 2>/dev/null \
  && echo "cadena demo inicializada" \
  || echo "⚠️  demo-setup falló — ejecútalo manualmente: cd $APP_ROOT/blockchain/gateway && npx tsx scripts/demo-setup.ts"

echo "═══ [8/8] nginx ═══"
sed "s/__DOMINIO__/$DOMINIO/g" "$APP_ROOT/deploy/aws/nginx.conf" > /etc/nginx/sites-available/inmobiliaria
ln -sf /etc/nginx/sites-available/inmobiliaria /etc/nginx/sites-enabled/inmobiliaria
rm -f /etc/nginx/sites-enabled/default
nginx -t && systemctl restart nginx

echo ""
echo "════════════════════════════════════════════════════════════════"
echo "  DESPLIEGUE COMPLETO → http://$DOMINIO/app/"
echo "  API:      http://$DOMINIO/api/pagos/planes/"
echo "  Gateway:  http://$DOMINIO/gateway/health  (si está configurado)"
echo "  Logs:     journalctl -u inmo-backend -f"
echo "════════════════════════════════════════════════════════════════"
echo ""
echo "PENDIENTE MANUAL: autoriza http://$DOMINIO en dashboard.pollar.xyz → Developers → Websites"
