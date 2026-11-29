# Programas Solana — Autogestión Inmobiliaria

Capa de confianza pública para el mercado inmobiliario boliviano. Tres programas Anchor que reemplazan la blockchain privada Hyperledger Fabric del sistema original. Ver `../MEGAPLAN-solana-inmobiliaria.md` para la planificación completa.

## Los 3 programas

| Programa | Qué hace | Instrucciones |
|---|---|---|
| `agri-registry` | Registro público verificable de títulos de propiedad. Solo hashes — jamás datos personales. | `register_property` · `transfer_property` · `flag_dispute` · `resolve_dispute` |
| `agri-escrow` | Escrow de anticrético, garantía de alquiler y arras en USDC. Ni el propietario ni la plataforma pueden tocar fondos unilateralmente. | `create_escrow` · `fund_escrow` · `accept_escrow` · `cancel_before_active` · `mutual_release` · `claim_timeout` · `open_dispute` · `resolve_dispute` |
| `agri-payments` | Recibos de pago inmutables por contrato/período. Pago USDC atómico (dinero y prueba son la misma tx) o reporte off-chain con confirmación bilateral. Historial = reputación crediticia portable. | `pay_usdc` · `report_payment_offchain` · `confirm_payment` · `dispute_payment` |

## Máquina de estados del escrow

```
Created ──fund──> Funded ──accept──> Active ──┬─ mutual_release (ambas partes) ──> Resolved
   │                │                         ├─ claim_timeout (tras end_ts+gracia) > Resolved
   │                │                         ├─ open_dispute ─> Disputed ──resolve_dispute──> Resolved
   └──cancel_before_active (solo depositor)──> Refunded        (árbitro + una parte, 2-de-3)
```

Salidas de fondos posibles — ninguna unilateral mientras el escrow está activo y sin vencer:
1. **Acuerdo mutuo con split** en puntos básicos (ej. deducción de garantía por daños del peritaje IA).
2. **Timeout**: vencido el plazo, la parte favorecida reclama todo sola — la protección central del anticrético.
3. **Arbitraje 2-de-3**: árbitro + cualquiera de las partes resuelven disputas con split.

## Reglas de privacidad (duras)

- On-chain: hashes, montos, timestamps, estados, pubkeys. **Nada más.**
- Nombres, CIs, direcciones, textos de contratos, fotos: **jamás** — lo que sube a Solana es inmutable y público para siempre.
- `owner_ref`, `contract_ref`, `terms_hash`, `doc_hash` son SHA-256 opacos calculados off-chain.

## Desarrollo

```bash
# Toolchain (Linux/macOS/WSL2 — en Windows usar WSL)
# Rust: curl --proto '=https' --tlsv1.2 -sSf https://sh.rustup.rs | sh
# Solana CLI: https://release.anza.xyz/stable/install
# Anchor 0.32.3: binario precompilado de github.com/solana-foundation/anchor/releases

anchor keys sync     # genera program IDs y sincroniza declare_id!/Anchor.toml
anchor build         # compila los 3 programas a BPF
anchor test          # levanta test-validator local + corre tests ts-mocha
```

## Tests

- `tests/escrow.ts` — ciclo de vida completo: camino feliz anticrético, split por daños 80/20, **timeout reclamado solo por el inquilino sin firma del propietario**, disputa con arbitraje 2-de-3, cancelación pre-aceptación, y casos negativos (extraños no pueden resolver, no hay movimiento unilateral).
- `tests/registry.ts` — registro, transferencia con trazabilidad, congelamiento en disputa, impostor rechazado, anti doble-registro.
- `tests/payments.ts` — pago USDC atómico confirmado de nacimiento, reporte off-chain QR + confirmación, disputa honesta, terceros rechazados, anti duplicado por período.

## Costos de red estimados (mainnet, SOL ~$150-200)

| Operación | Costo |
|---|---|
| Crear escrow + vault | ~$1.30 una vez (rent, recuperable al cerrar) |
| Crear registro de inmueble | ~$0.70 una vez (rent) |
| Cada firma/liberación/pago | ~$0.001 |
| **Ciclo de vida completo de un contrato** | **< $2** |
