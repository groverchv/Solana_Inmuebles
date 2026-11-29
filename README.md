# Autogestión Inmobiliaria 360°

**Plataforma inmobiliaria para Bolivia con escrow de anticrético en USDC sobre Solana, pagos fiat por QR bancario (Pollar), voz IA (ElevenLabs), importación de avisos con IA (Firecrawl) y base de datos en Supabase.**

## Demo en vivo

**https://inmuebles-solana.duckdns.org**

| Credencial | Valor |
|---|---|
| Admin | `admin@autogestion.bo` / `admin123` |
| Propietarios | cualquier usuario del seed, password `usuario123` |

---

## Qué se puede demostrar en vivo

| Función | Dónde | Qué hace |
|---|---|---|
| **Escrow anticrético on-chain** | `/anticretico-solana` | Crea un escrow real en USDC sobre Solana: fondeo, liberación por consenso, disputas 2-de-3 — ejecutado por programas Anchor propios |
| **Pago fiat con QR bancario** | `/mi-plan` | Login con Google → wallet embebida Solana → modal de rampa Pollar: pago en bolivianos que se convierte a USDC |
| **Importación IA de avisos** | `/publicar` | Pegas la URL de un aviso de cualquier portal inmobiliario y Firecrawl + IA rellena el formulario solo (título, precio, zona, m²...) |
| **Narración de voz IA** | cualquier propiedad → botón "Escuchar" | ElevenLabs narra la ficha en español con voz natural, cacheada para no consumir créditos |
| **Panel blockchain admin** | Panel Admin → Blockchain | Slot en vivo del validador, estado de los 3 programas, relayer |
| Marketplace + tours 360° | `/propiedades` | Búsqueda, mapas Leaflet, tours virtuales, contratos digitales, chat |

---

## Arquitectura

```
Usuario boliviano
   │  paga con QR bancario (BOB)
   ▼
Pollar (rampa fiat) ──► USDC en wallet Solana ──► ESCROW ANTICRÉTICO (Anchor)
                                                         │
Frontend React ──► Backend Django ──► blockchain/gateway ──► Solana validator
   (Vite)            (waitress)         (Node/TS API)         (solana 4.4.2)
       │                  │
       │              Supabase Postgres ◄────────────────────┘
       │              (toda la DB productiva)
       │
       ├── ElevenLabs API (voz IA, via backend)
       └── Firecrawl API (scraping IA, via backend)
```

### Componentes

| Carpeta | Qué es |
|---|---|
| `Backend/` | API Django REST — inmuebles, contratos, usuarios, voz IA, importación IA, ML/visión |
| `Frontend/` | React 19 + Vite — marketplace, tours 360°, escrow, integración SDK Pollar |
| `blockchain/programs/` | 3 programas Anchor: registry, escrow, payments — **17/17 tests passing** |
| `blockchain/gateway/` | API Node/TS — wallets, escrow, outbox a chain |
| `deploy/aws/` | Paquete completo de despliegue EC2 (bootstrap, nginx, systemd) |
| `MEGAPLAN-solana-inmobiliaria.md` | Documento maestro de arquitectura |

### Programas Solana (Anchor)

| Programa | ID | Función |
|---|---|---|
| **agri_registry** | `8yVqUCdVfgvbnm34u8RAz3UQ3F7KpFdroVqaEhJgAV2h` | Registro de títulos de propiedad con hash, anti doble-venta |
| **agri_escrow** | `5FkW1ewktdU8kobvFeHjjerBNTct1NRsqguP27FDTsvz` | Escrow anticrético/alquiler en USDC: fondeo, liberación, splits, disputas 2-de-3, timeout |
| **agri_payments** | `GNUk7Tkk2cYwkAtdiQXvKtjZ1aL8KRRV3HM4mXox3tu7` | Pagos USDC con recibo inmutable on-chain y reputación |

---

## Sponsors del hackathon — qué se usa de verdad

| Sponsor | Estado | Integración |
|---|---|---|
| **Solana** | ✅ Núcleo | 3 programas Anchor propios, 17/17 tests, escrow anticrético end-to-end con transacciones reales |
| **Pollar** | ✅ Funcional | SDK `@pollar/react` completo: login social, wallet embebida Solana, modal de rampa fiat→USDC |
| **Supabase** | ✅ Núcleo | Toda la base de datos productiva (usuarios, inmuebles, contratos, pagos, reseñas) |
| **ElevenLabs** | ✅ Verificado | `GET /api/inmuebles/lista/{id}/voz/` — narración real de fichas, verificado en producción |
| **Firecrawl** | ✅ Verificado | `POST /api/inmuebles/lista/importar_portal/` — extracción real probada con infocasas.com.bo |
| **Solana Mobile** | ⚠️ Parcial | App PWA-responsive; Mobile Wallet Adapter como roadmap |
| **Byte** | ❌ No aplica | Gamificación no encaja en el dominio |

---

## Puesta en marcha (desarrollo local)

### 1. Backend — puerto 8001

```bash
cd Backend
python -m venv venv && venv\Scripts\activate
pip install -r requirements.txt
python manage.py migrate
python seed_data.py              # dataset demo: 12 usuarios, 11 inmuebles, 5 contratos
python -m waitress --listen=127.0.0.1:8001 config.wsgi:application
```

> Se usa **waitress** (no runserver): el pool de threads persistentes mantiene calientes las conexiones a Supabase — con runserver cada request pagaba ~2s de reconexión a Oregon.

### 2. Frontend — puerto 5174

```bash
cd Frontend
npm install
npm run dev
```

### 3. Validador Solana + gateway — puertos 8899 / 4000

En WSL Ubuntu (toolchain solana **4.4.x** — los programas están compilados contra ese ABI):

```bash
cd ~/agri-build && anchor build
solana-test-validator --reset \
  --bpf-program 8yVqUCdVfgvbnm34u8RAz3UQ3F7KpFdroVqaEhJgAV2h target/deploy/agri_registry.so \
  --bpf-program 5FkW1ewktdU8kobvFeHjjerBNTct1NRsqguP27FDTsvz target/deploy/agri_escrow.so \
  --bpf-program GNUk7Tkk2cYwkAtdiQXvKtjZ1aL8KRRV3HM4mXox3tu7 target/deploy/agri_payments.so
```

En Windows:

```bash
cd blockchain/gateway
npm install && npm run sync-idl && npm run dev     # health: localhost:4000/api/health
```

### Configuración de servicios

Las keys (Supabase, Pollar, ElevenLabs, Firecrawl, Cloudinary) viven en `Backend/.env` y `blockchain/gateway/.env` — **nunca se commitean**. Para Pollar en local: autorizar `http://localhost:5174` en dashboard.pollar.xyz → Developers → Websites (orígenes y redirect URIs).

---

## Despliegue en producción

El sistema completo corre en un **AWS EC2 t2.micro** (capa gratuita) detrás de nginx con HTTPS de Let's Encrypt. Paquete automatizado en `deploy/aws/`:

```
Internet → nginx :443 (inmuebles-solana.duckdns.org)
             ├── /app/     → build estático React (compilado en PC, el micro no tiene RAM para vite build)
             ├── /api/     → Django waitress :8001 → Supabase
             ├── /gateway/ → solana-gateway :4000
             └── interno: solana-test-validator :8899 con los 3 programas precargados
```

Ver `deploy/aws/README.md` para la guía paso a paso.

---

## Verificación

| Qué | Cómo | Estado |
|---|---|---|
| Programas Anchor | `anchor test` en `blockchain/programs/` (WSL) | 17/17 passing |
| Backend | `python manage.py check` | sin issues |
| Gateway | `curl :4000/api/health` | `{"status":"UP"}` |
| Producción | https://inmuebles-solana.duckdns.org | ✅ viva |
