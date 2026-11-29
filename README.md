# Autogestión Inmobiliaria 360° — Solana + IA

Plataforma inmobiliaria para Bolivia con **escrow de anticrético en USDC sobre Solana**, registro de títulos on-chain, pagos con recibo inmutable, rampa fiat BOB↔USDC vía **Pollar (QR bancario boliviano)**, base de datos en **Supabase**, y un ecosistema de IA/visión 360° para exploración inmersiva de propiedades.

> La capa blockchain corre sobre **Solana** (programas Anchor) y los pagos fiat por **Pollar**.

---

## Arquitectura

```
Usuario boliviano
   │  paga con QR bancario (BOB)
   ▼
Pollar (ramp) ──► USDC en Solana ──► ESCROW ANTICRÉTICO (programa Anchor)
                                          │
Frontend React ──► Backend Django ──► blockchain/gateway (Node/TS API) ──► Solana
   (:5174)            (:8001)               (:4000)                     (localnet :8899 / devnet)
                          │                     │
                          └──── Supabase Postgres (compartida) ───────┘
```

### Componentes

| Carpeta | Qué es |
|---|---|
| `Backend/` | API Django REST — inmuebles, contratos, usuarios, IA/ML, calidad de vida |
| `Frontend/` | React 19 + Vite — marketplace, tours 360°, página `/anticretico-solana` |
| `blockchain/programs/` | 3 programas Anchor: `agri_registry`, `agri_escrow`, `agri_payments` |
| `blockchain/gateway/` | API Node/TS — wallets embebidas, escrow, ramp Pollar, outbox a chain |
| `docs/` | Megaplan de arquitectura + logos |
| `deploy/` | docker-compose, netlify, Procfile |
| `AGENTS.md` | Notas operativas acumuladas (toolchain, gotchas) |

### Programas Solana (Anchor)

- **agri_registry** `8yVqUCdVfgvbnm34u8RAz3UQ3F7KpFdroVqaEhJgAV2h` — registro de títulos de propiedad con hash, anti doble-venta, trazabilidad
- **agri_escrow** `5FkW1ewktdU8kobvFeHjjerBNTct1NRsqguP27FDTsvz` — escrow anticrético/alquiler en USDC: fondeo, liberación por consenso, splits, disputas 2-de-3, timeout
- **agri_payments** `GNUk7Tkk2cYwkAtdiQXvKtjZ1aL8KRRV3HM4mXox3tu7` — pagos USDC con recibo inmutable on-chain y reputación

Tests: **17/17 passing** en localnet (`anchor test` dentro de `blockchain/programs/` (vía WSL)).

---

## Puesta en marcha (desarrollo)

### 1. Backend Django — puerto 8001

```bash
cd Backend
python -m venv venv
venv\Scripts\activate
pip install Django djangorestframework django-cors-headers python-dotenv psycopg2-binary Pillow djangorestframework-simplejwt cloudinary django-cloudinary-storage django-filter whitenoise reportlab channels daphne numpy pandas scikit-learn joblib opencv-python-headless firebase-admin
python manage.py migrate
python seed_data.py        # carga el dataset demo completo
python manage.py runserver 127.0.0.1:8001
```

> **Ojo:** el puerto 8000 lo usa el gossip del validador Solana en WSL — por eso el backend corre en **8001**.

### 2. Frontend — puerto 5174

```bash
cd Frontend
npm install
npm run dev
```

`Frontend/.env` debe contener: `VITE_API_URL=http://localhost:8001/api`

### 3. Solana localnet + gateway — puertos 8899 / 4000

En WSL Ubuntu:

```bash
cd ~/agri-build && anchor build                          # compila los 3 programas
solana-test-validator --reset \
  --bpf-program 8yVqUCdVfgvbnm34u8RAz3UQ3F7KpFdroVqaEhJgAV2h target/deploy/agri_registry.so \
  --bpf-program 5FkW1ewktdU8kobvFeHjjerBNTct1NRsqguP27FDTsvz target/deploy/agri_escrow.so \
  --bpf-program GNUk7Tkk2cYwkAtdiQXvKtjZ1aL8KRRV3HM4mXox3tu7 target/deploy/agri_payments.so
```

En Windows:

```bash
cd blockchain/gateway
npm install
npm run sync-idl
npm run dev          # gateway en :4000 — health: /api/health
```

### Dataset y credenciales demo

`python seed_data.py` carga: 12 usuarios, 11 inmuebles con 42 fotos (Cloudinary), 5 contratos (incluye un anticrético de 25.000), pagos, chats, reseñas, tours 360°.

```
admin@autogestion.bo / admin123
groverchoquevillca80@gmail.com / muerte
propietarios: usuario123  (ej: juan.perez@gmail.com)
```

Las credenciales de servicios (Supabase, Pollar, ElevenLabs, Firecrawl, Cloudinary, Groq, Gemini) viven en `blockchain/gateway/.env` y `Backend/.env` — **nunca commitear**.

---

## Integraciones de sponsors (hackathon)

**Implementadas en código:**
- **Solana** — núcleo: 3 programas Anchor (escrow, registry, payments), 17/17 tests en localnet, flujo anticrético end-to-end verificado on-chain
- **Pollar** — endpoint `/api/ramp` en el gateway para rampa BOB↔USDC con QR bancario (modo fallback si la API testnet no responde)
- **Supabase** — Postgres compartida entre Django y el gateway, esquema productivo ya migrado

**Credenciales listas, integración de código pendiente:**
- **ElevenLabs** — voz del guía virtual de tours 360° (key en `.env`)
- **Firecrawl** — scraping de listados para dataset del valuador ML (key en `.env`)

**Solo planificado (sin código aún):**
- **Solana Mobile** — Mobile Wallet Adapter para firmar escrow desde app móvil; la app Flutter no está en este repo

## Capa IA existente (Backend)

El backend conserva el ecosistema de modelos de visión/ML del proyecto original: YOLOv8 inmobiliario, depth estimation 360°, valuador de alquiler/venta, scoring de inquilinos, walk score geoespacial y el visor equirrectangular 360° con guía virtual. Endpoints bajo `/api/inmuebles/calidad-vida/`.

## Verificación

- Programas Anchor: `cd blockchain/programs && anchor test` → 17/17
- Backend: `python manage.py check` → sin issues
- Gateway: `curl http://localhost:4000/api/health` → `{"status":"UP"}`
# Solana_Inmuebles
