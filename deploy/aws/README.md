# Despliegue en AWS — Plataforma Inmobiliaria Solana

Guía paso a paso para levantar **todo el sistema** en un solo EC2:
frontend React + backend Django + gateway Solana + validador Solana con los
3 programas Anchor precargados. La base de datos ya vive en Supabase (nube) —
no hay nada que migrar.

```
Internet → EC2 :80 (nginx)
             ├── /app/      → frontend React estático (vite build)
             ├── /api/      → Django waitress :8001  → Supabase Postgres
             ├── /gateway/  → solana-gateway Node :4000
             └── (interno) solana-test-validator :8899 con los 3 programas
```

## Costo: $0 con capa gratuita

`t3.micro` (1 vCPU, 1 GB): gratis 750 h/mes los primeros 12 meses de tu cuenta.
Para caber en 1 GB RAM el paquete hace dos cosas: **swap de 2 GB** en el
servidor y **el frontend se compila en tu PC** (el build necesita ~1.5 GB solo
él) subiendo solo el resultado. El disco gratis son 30 GB gp3 — úsalos todos.

---

## Paso 1 — Crear la instancia EC2 (~5 min)

1. Consola AWS → **EC2 → Launch instance**
2. **AMI:** Ubuntu Server 24.04 LTS (64-bit x86)
3. **Tipo:** `t3.micro` (capa gratuita — cuentas nuevas tienen límite de 1 vCPU, no aceptará nada más grande)
4. **Key pair:** crea una y descarga el `.pem` — la necesitas para entrar
5. **Security group — abrir:**
   | Puerto | Origen | Para qué |
   |---|---|---|
   | 22 | tu IP | SSH |
   | 80 | 0.0.0.0/0 | web (la demo) |
6. **Disco:** 30 GiB gp3 (el máximo que cubre la capa gratuita)
7. Launch. Anota la **IP pública**.

> Sin dominio la demo funciona por IP. Si quieres dominio gratis:
> duckdns.org → crea `tunombre.duckdns.org` apuntando a la IP (2 min).

## Paso 2 — Compilar en tu PC y subir (Git Bash)

```bash
cd /d/Solana/Autogestion-Inmobiliaria
bash deploy/aws/construir-y-subir.sh <IP-PUBLICA> ~/ruta/a/tu-llave.pem
```

Esto compila el frontend localmente apuntando a la IP del servidor y sube
todo, incluido el `dist/` precompilado (el micro no tiene RAM para compilar).

## Paso 3 — Copiar los secretos (no viajan en el rsync por seguridad)

```bash
scp -i ~/ruta/a/tu-llave.pem Backend/.env ubuntu@<IP>:/opt/inmobiliaria/Backend/.env
scp -i ~/ruta/a/tu-llave.pem blockchain/gateway/.env ubuntu@<IP>:/opt/inmobiliaria/blockchain/gateway/.env
```

## Paso 4 — Aprovisionar el servidor (~10-15 min, mayoría npm install)

```bash
ssh -i ~/ruta/a/tu-llave.pem ubuntu@<IP>
cd /opt/inmobiliaria

# Edita el .env del backend para producción ANTES de arrancar:
nano Backend/.env
#   DEBUG=False
#   ALLOWED_HOSTS=<IP-o-dominio>,localhost
#   CORS_ALLOW_ALL_ORIGINS=False
#   CORS_ALLOWED_ORIGINS=http://<IP-o-dominio>

sudo bash deploy/aws/bootstrap.sh <IP-o-dominio>
```

El bootstrap instala todo, compila el frontend, precarga los 3 programas
Solana en el validador, inicializa la cadena demo (USDC + wallets) y deja
3 servicios systemd corriendo: `inmo-validator`, `inmo-backend`, `inmo-gateway`.

## Paso 5 — Últimos ajustes manuales

1. **Pollar:** dashboard.pollar.xyz → Developers → Websites → agregar
   `http://<IP-o-dominio>` (sin esto el login de billetera da 403, igual que pasó en local)
2. Verificar: `http://<IP>/app/` carga, login demo funciona, "Escuchar" genera voz

## Operación día a día

```bash
# ver logs
sudo journalctl -u inmo-backend -f
sudo journalctl -u inmo-validator -f

# reiniciar un servicio
sudo systemctl restart inmo-backend

# actualizar código: repetir Paso 2 y luego
sudo systemctl restart inmo-backend inmo-gateway
# (si cambió el frontend: cd Frontend && npm run build)
```

## Notas y límites honestos

- **El validador Solana es local al servidor** — igual que en tu máquina. Las
  transacciones escrow son reales y verificables en vivo durante la demo
  (logs, cuentas), pero no aparecen en Solscan público. Para eso hace falta
  el deploy a devnet (bloqueado: la wallet de deploy no tiene SOL — con
  2-3 SOL de faucet queda desbloqueado y `deploy-devnet.sh` ya existe).
- **HTTP, no HTTPS.** Para la demo basta. Si un sponsor exige HTTPS (algunos
  OAuth son estrictos), `sudo apt install certbot python3-certbot-nginx &&
  sudo certbot --nginx -d tudominio.duckdns.org` — requiere dominio, no IP.
- **El ledger del validador se resetea** si la instancia se reinicia con
  `--reset`. Para una demo de un día no importa; el bootstrap re-inicializa
  con `demo-setup.ts`.
- Firewall del validador: el RPC 8899 **no se expone** — solo lo usan los
  servicios internos. No abras ese puerto en el security group.
