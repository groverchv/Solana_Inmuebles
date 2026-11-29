use anchor_lang::prelude::*;
use anchor_spl::token::{self, Mint, Token, TokenAccount, Transfer};

declare_id!("5FkW1ewktdU8kobvFeHjjerBNTct1NRsqguP27FDTsvz");

/// Escrow de fondos en USDC para anticrético, garantía de alquiler y arras.
///
/// Ni el propietario ni la plataforma pueden tocar los fondos unilateralmente:
/// el vault es propiedad del PDA del programa. Las salidas posibles son:
///   - liberación mutua con split acordado (ambas partes firman)
///   - timeout a favor de la parte configurada (una sola firma, tras end_ts + gracia)
///   - resolución de disputa por árbitro + una de las partes (2-de-3)
#[program]
pub mod agri_escrow {
    use super::*;

    /// Crea el escrow y su vault. No mueve fondos todavía.
    pub fn create_escrow(
        ctx: Context<CreateEscrow>,
        contract_ref: [u8; 32],
        kind: EscrowKind,
        amount: u64,
        end_ts: i64,
        grace_seconds: i64,
        timeout_favors: TimeoutParty,
        terms_hash: [u8; 32],
    ) -> Result<()> {
        require!(amount > 0, EscrowError::ZeroAmount);
        require!(end_ts > Clock::get()?.unix_timestamp, EscrowError::EndInPast);
        require!(grace_seconds >= 0, EscrowError::InvalidGrace);
        require!(
            ctx.accounts.beneficiary.key() != ctx.accounts.depositor.key(),
            EscrowError::SameParties
        );

        let escrow = &mut ctx.accounts.escrow;
        escrow.contract_ref = contract_ref;
        escrow.kind = kind;
        escrow.depositor = ctx.accounts.depositor.key();
        escrow.beneficiary = ctx.accounts.beneficiary.key();
        escrow.arbitrator = ctx.accounts.arbitrator.key();
        escrow.vault = ctx.accounts.vault.key();
        escrow.mint = ctx.accounts.mint.key();
        escrow.amount = amount;
        escrow.state = EscrowState::Created;
        escrow.terms_hash = terms_hash;
        escrow.end_ts = end_ts;
        escrow.grace_seconds = grace_seconds;
        escrow.timeout_favors = timeout_favors;
        escrow.created_at = Clock::get()?.unix_timestamp;
        escrow.bump = ctx.bumps.escrow;

        emit!(EscrowCreated {
            escrow: escrow.key(),
            contract_ref,
            kind,
            depositor: escrow.depositor,
            beneficiary: escrow.beneficiary,
            amount,
            end_ts,
        });
        Ok(())
    }

    /// El depositante transfiere los USDC al vault del escrow.
    /// Puede ir en la misma transacción que create_escrow.
    pub fn fund_escrow(ctx: Context<FundEscrow>) -> Result<()> {
        let amount = ctx.accounts.escrow.amount;
        require!(
            ctx.accounts.escrow.state == EscrowState::Created,
            EscrowError::InvalidState
        );
        require_keys_eq!(
            ctx.accounts.depositor.key(),
            ctx.accounts.escrow.depositor,
            EscrowError::NotDepositor
        );

        token::transfer(ctx.accounts.transfer_ctx(), amount)?;

        let escrow = &mut ctx.accounts.escrow;
        escrow.state = EscrowState::Funded;
        emit!(EscrowFunded {
            escrow: escrow.key(),
            amount: escrow.amount,
        });
        Ok(())
    }

    /// El beneficiario acepta los términos — el escrow queda activo y
    /// bloqueado hasta vencimiento, acuerdo mutuo o disputa.
    pub fn accept_escrow(ctx: Context<PartyAction>) -> Result<()> {
        let escrow = &mut ctx.accounts.escrow;
        require!(
            escrow.state == EscrowState::Funded,
            EscrowError::InvalidState
        );
        require_keys_eq!(
            ctx.accounts.party.key(),
            escrow.beneficiary,
            EscrowError::NotBeneficiary
        );

        escrow.state = EscrowState::Active;
        emit!(EscrowActivated {
            escrow: escrow.key(),
        });
        Ok(())
    }

    /// Cancelación unilateral del depositante ANTES de que el beneficiario
    /// acepte — devuelve los fondos y cierra el escrow.
    pub fn cancel_before_active(ctx: Context<Settlement>) -> Result<()> {
        {
            let escrow = &ctx.accounts.escrow;
            require!(
                escrow.state == EscrowState::Funded || escrow.state == EscrowState::Created,
                EscrowError::InvalidState
            );
            require_keys_eq!(
                ctx.accounts.party.key(),
                escrow.depositor,
                EscrowError::NotDepositor
            );
        }

        let amount = ctx.accounts.vault.amount;
        if amount > 0 {
            transfer_signed(
                &ctx.accounts.token_program,
                &ctx.accounts.escrow,
                &ctx.accounts.vault,
                &ctx.accounts.depositor_ata,
                amount,
            )?;
        }
        close_vault_signed(
            &ctx.accounts.token_program,
            &ctx.accounts.escrow,
            &ctx.accounts.vault,
            ctx.accounts.party.to_account_info(),
        )?;
        let escrow = &mut ctx.accounts.escrow;
        escrow.state = EscrowState::Refunded;

        emit!(EscrowRefunded {
            escrow: escrow.key(),
            amount,
        });
        Ok(())
    }

    /// Liberación por acuerdo mutuo con split en puntos básicos.
    /// AMBAS partes deben firmar la misma transacción — depositor y
    /// beneficiary son firmantes requeridos en el contexto.
    /// `bps_to_beneficiary`: 0 = todo al depositante, 10_000 = todo al beneficiario.
    pub fn mutual_release(ctx: Context<MutualSettlement>, bps_to_beneficiary: u16) -> Result<()> {
        require!(bps_to_beneficiary <= 10_000, EscrowError::InvalidBps);
        {
            let escrow = &ctx.accounts.escrow;
            require!(
                escrow.state == EscrowState::Active || escrow.state == EscrowState::Disputed,
                EscrowError::InvalidState
            );
        }

        let vault_amount = ctx.accounts.vault.amount;
        let (to_depositor, to_beneficiary) = split_amount(vault_amount, bps_to_beneficiary)?;

        if to_depositor > 0 {
            transfer_signed(
                &ctx.accounts.token_program,
                &ctx.accounts.escrow,
                &ctx.accounts.vault,
                &ctx.accounts.depositor_ata,
                to_depositor,
            )?;
        }
        if to_beneficiary > 0 {
            transfer_signed(
                &ctx.accounts.token_program,
                &ctx.accounts.escrow,
                &ctx.accounts.vault,
                &ctx.accounts.beneficiary_ata,
                to_beneficiary,
            )?;
        }
        close_vault_signed(
            &ctx.accounts.token_program,
            &ctx.accounts.escrow,
            &ctx.accounts.vault,
            ctx.accounts.depositor.to_account_info(),
        )?;

        let escrow = &mut ctx.accounts.escrow;
        escrow.state = EscrowState::Resolved;
        emit!(EscrowSettled {
            escrow: escrow.key(),
            to_depositor,
            to_beneficiary,
            path: SettlementPath::Mutual,
        });
        Ok(())
    }

    /// Timeout: vencido end_ts + gracia, la parte favorecida reclama TODO
    /// sin firma de la contraparte. La protección central del anticrético.
    pub fn claim_timeout(ctx: Context<Settlement>) -> Result<()> {
        let timeout_favors;
        {
            let escrow = &ctx.accounts.escrow;
            require!(
                escrow.state == EscrowState::Active,
                EscrowError::InvalidState
            );
            let now = Clock::get()?.unix_timestamp;
            let claimable_after = escrow
                .end_ts
                .checked_add(escrow.grace_seconds)
                .ok_or(EscrowError::Overflow)?;
            require!(now >= claimable_after, EscrowError::TooEarly);

            let favored = match escrow.timeout_favors {
                TimeoutParty::Depositor => escrow.depositor,
                TimeoutParty::Beneficiary => escrow.beneficiary,
            };
            require_keys_eq!(
                ctx.accounts.party.key(),
                favored,
                EscrowError::NotFavoredParty
            );
            timeout_favors = escrow.timeout_favors;
        }

        let vault_amount = ctx.accounts.vault.amount;
        let (to_depositor, to_beneficiary) = match timeout_favors {
            TimeoutParty::Depositor => (vault_amount, 0u64),
            TimeoutParty::Beneficiary => (0u64, vault_amount),
        };

        if to_depositor > 0 {
            transfer_signed(
                &ctx.accounts.token_program,
                &ctx.accounts.escrow,
                &ctx.accounts.vault,
                &ctx.accounts.depositor_ata,
                to_depositor,
            )?;
        }
        if to_beneficiary > 0 {
            transfer_signed(
                &ctx.accounts.token_program,
                &ctx.accounts.escrow,
                &ctx.accounts.vault,
                &ctx.accounts.beneficiary_ata,
                to_beneficiary,
            )?;
        }
        close_vault_signed(
            &ctx.accounts.token_program,
            &ctx.accounts.escrow,
            &ctx.accounts.vault,
            ctx.accounts.party.to_account_info(),
        )?;

        let escrow = &mut ctx.accounts.escrow;
        escrow.state = EscrowState::Resolved;
        emit!(EscrowSettled {
            escrow: escrow.key(),
            to_depositor,
            to_beneficiary,
            path: SettlementPath::Timeout,
        });
        Ok(())
    }

    /// Abre una disputa — congela el escrow hasta resolución.
    /// Cualquiera de las dos partes puede abrirla.
    pub fn open_dispute(ctx: Context<PartyAction>, evidence_hash: [u8; 32]) -> Result<()> {
        let escrow = &mut ctx.accounts.escrow;
        require!(
            escrow.state == EscrowState::Active,
            EscrowError::InvalidState
        );
        let party = ctx.accounts.party.key();
        require!(
            party == escrow.depositor || party == escrow.beneficiary,
            EscrowError::NotAParty
        );

        escrow.state = EscrowState::Disputed;
        emit!(DisputeOpened {
            escrow: escrow.key(),
            opened_by: party,
            evidence_hash,
        });
        Ok(())
    }

    /// Resolución de disputa: firma el árbitro + al menos una parte (2-de-3).
    /// El árbitro decide el split en puntos básicos.
    pub fn resolve_dispute(
        ctx: Context<ArbitratedSettlement>,
        bps_to_beneficiary: u16,
        resolution_hash: [u8; 32],
    ) -> Result<()> {
        require!(bps_to_beneficiary <= 10_000, EscrowError::InvalidBps);
        {
            let escrow = &ctx.accounts.escrow;
            require!(
                escrow.state == EscrowState::Disputed,
                EscrowError::InvalidState
            );
            require_keys_eq!(
                ctx.accounts.arbitrator.key(),
                escrow.arbitrator,
                EscrowError::NotArbitrator
            );
            let party = ctx.accounts.party.key();
            require!(
                party == escrow.depositor || party == escrow.beneficiary,
                EscrowError::NotAParty
            );
        }

        let vault_amount = ctx.accounts.vault.amount;
        let (to_depositor, to_beneficiary) = split_amount(vault_amount, bps_to_beneficiary)?;

        if to_depositor > 0 {
            transfer_signed(
                &ctx.accounts.token_program,
                &ctx.accounts.escrow,
                &ctx.accounts.vault,
                &ctx.accounts.depositor_ata,
                to_depositor,
            )?;
        }
        if to_beneficiary > 0 {
            transfer_signed(
                &ctx.accounts.token_program,
                &ctx.accounts.escrow,
                &ctx.accounts.vault,
                &ctx.accounts.beneficiary_ata,
                to_beneficiary,
            )?;
        }
        close_vault_signed(
            &ctx.accounts.token_program,
            &ctx.accounts.escrow,
            &ctx.accounts.vault,
            ctx.accounts.arbitrator.to_account_info(),
        )?;

        let escrow = &mut ctx.accounts.escrow;
        escrow.state = EscrowState::Resolved;
        emit!(EscrowSettled {
            escrow: escrow.key(),
            to_depositor,
            to_beneficiary,
            path: SettlementPath::Arbitration,
        });
        emit!(DisputeResolvedEvent {
            escrow: escrow.key(),
            resolution_hash,
        });
        Ok(())
    }
}

// =========================================================================
//  Lógica de liquidación compartida
// =========================================================================

// =========================================================================
//  Lógica de liquidación compartida
// =========================================================================

fn split_amount(vault_amount: u64, bps_to_beneficiary: u16) -> Result<(u64, u64)> {
    let to_beneficiary = (vault_amount as u128)
        .checked_mul(bps_to_beneficiary as u128)
        .ok_or(EscrowError::Overflow)?
        .checked_div(10_000u128)
        .ok_or(EscrowError::Overflow)? as u64;
    let to_depositor = vault_amount
        .checked_sub(to_beneficiary)
        .ok_or(EscrowError::Overflow)?;
    Ok((to_depositor, to_beneficiary))
}

/// CPI de transferencia desde el vault firmada por el PDA del escrow.
fn transfer_signed<'info>(
    token_program: &Program<'info, Token>,
    escrow: &Account<'info, Escrow>,
    vault: &Account<'info, TokenAccount>,
    to: &Account<'info, TokenAccount>,
    amount: u64,
) -> Result<()> {
    let contract_ref = escrow.contract_ref;
    let mint_key = escrow.mint;
    let bump = escrow.bump;
    let seeds: [&[u8]; 4] = [b"escrow", contract_ref.as_ref(), mint_key.as_ref(), &[bump]];
    let signer = &[&seeds[..]];
    let cpi = CpiContext::new_with_signer(
        token_program.to_account_info(),
        Transfer {
            from: vault.to_account_info(),
            to: to.to_account_info(),
            authority: escrow.to_account_info(),
        },
        signer,
    );
    token::transfer(cpi, amount)
}

/// Cierra el vault y devuelve el rent al destino indicado.
fn close_vault_signed<'info>(
    token_program: &Program<'info, Token>,
    escrow: &Account<'info, Escrow>,
    vault: &Account<'info, TokenAccount>,
    rent_destination: AccountInfo<'info>,
) -> Result<()> {
    let contract_ref = escrow.contract_ref;
    let mint_key = escrow.mint;
    let bump = escrow.bump;
    let seeds: [&[u8]; 4] = [b"escrow", contract_ref.as_ref(), mint_key.as_ref(), &[bump]];
    let signer = &[&seeds[..]];
    let cpi = CpiContext::new_with_signer(
        token_program.to_account_info(),
        anchor_spl::token::CloseAccount {
            account: vault.to_account_info(),
            destination: rent_destination,
            authority: escrow.to_account_info(),
        },
        signer,
    );
    anchor_spl::token::close_account(cpi)
}

// =========================================================================
//  Contextos de cuentas
// =========================================================================

#[derive(Accounts)]
#[instruction(contract_ref: [u8; 32])]
pub struct CreateEscrow<'info> {
    #[account(
        init,
        payer = depositor,
        space = Escrow::SPACE,
        seeds = [b"escrow", contract_ref.as_ref(), mint.key().as_ref()],
        bump
    )]
    pub escrow: Account<'info, Escrow>,
    /// Vault USDC propiedad del PDA del escrow — nadie más puede moverlo.
    #[account(
        init,
        payer = depositor,
        seeds = [b"vault", escrow.key().as_ref()],
        bump,
        token::mint = mint,
        token::authority = escrow,
    )]
    pub vault: Account<'info, TokenAccount>,
    pub mint: Account<'info, Mint>,
    /// CHECK: solo se almacena la pubkey, nunca se leen datos.
    pub beneficiary: AccountInfo<'info>,
    /// CHECK: solo se almacena la pubkey, nunca se leen datos.
    pub arbitrator: AccountInfo<'info>,
    #[account(mut)]
    pub depositor: Signer<'info>,
    pub system_program: Program<'info, System>,
    pub token_program: Program<'info, Token>,
    pub rent: Sysvar<'info, Rent>,
}

#[derive(Accounts)]
pub struct FundEscrow<'info> {
    #[account(mut)]
    pub escrow: Account<'info, Escrow>,
    #[account(
        mut,
        constraint = vault.key() == escrow.vault @ EscrowError::VaultMismatch,
    )]
    pub vault: Account<'info, TokenAccount>,
    #[account(
        mut,
        constraint = depositor_ata.owner == depositor.key() @ EscrowError::InvalidAta,
        constraint = depositor_ata.mint == escrow.mint @ EscrowError::InvalidAta,
    )]
    pub depositor_ata: Account<'info, TokenAccount>,
    pub depositor: Signer<'info>,
    pub token_program: Program<'info, Token>,
}

impl<'info> FundEscrow<'info> {
    fn transfer_ctx(&self) -> CpiContext<'_, '_, '_, 'info, Transfer<'info>> {
        CpiContext::new(
            self.token_program.to_account_info(),
            Transfer {
                from: self.depositor_ata.to_account_info(),
                to: self.vault.to_account_info(),
                authority: self.depositor.to_account_info(),
            },
        )
    }
}

/// Contexto para acciones de una sola parte sin movimiento de fondos
/// (accept_escrow, open_dispute).
#[derive(Accounts)]
pub struct PartyAction<'info> {
    #[account(mut)]
    pub escrow: Account<'info, Escrow>,
    pub party: Signer<'info>,
}

/// Contexto de liquidación unilateral (cancel_before_active, claim_timeout).
#[derive(Accounts)]
pub struct Settlement<'info> {
    #[account(mut)]
    pub escrow: Account<'info, Escrow>,
    #[account(
        mut,
        constraint = vault.key() == escrow.vault @ EscrowError::VaultMismatch,
    )]
    pub vault: Account<'info, TokenAccount>,
    #[account(
        mut,
        constraint = depositor_ata.mint == escrow.mint @ EscrowError::InvalidAta,
        constraint = depositor_ata.owner == escrow.depositor @ EscrowError::InvalidAta,
    )]
    pub depositor_ata: Account<'info, TokenAccount>,
    #[account(
        mut,
        constraint = beneficiary_ata.mint == escrow.mint @ EscrowError::InvalidAta,
        constraint = beneficiary_ata.owner == escrow.beneficiary @ EscrowError::InvalidAta,
    )]
    pub beneficiary_ata: Account<'info, TokenAccount>,
    #[account(mut)]
    pub party: Signer<'info>,
    pub token_program: Program<'info, Token>,
}

/// Contexto de liberación mutua — AMBAS partes son firmantes requeridos.
/// Las constraints de los signers contra escrow.depositor/beneficiary
/// hacen imposible suplantar a una de las partes.
#[derive(Accounts)]
pub struct MutualSettlement<'info> {
    #[account(mut)]
    pub escrow: Account<'info, Escrow>,
    #[account(
        mut,
        constraint = vault.key() == escrow.vault @ EscrowError::VaultMismatch,
    )]
    pub vault: Account<'info, TokenAccount>,
    #[account(
        mut,
        constraint = depositor_ata.mint == escrow.mint @ EscrowError::InvalidAta,
        constraint = depositor_ata.owner == escrow.depositor @ EscrowError::InvalidAta,
    )]
    pub depositor_ata: Account<'info, TokenAccount>,
    #[account(
        mut,
        constraint = beneficiary_ata.mint == escrow.mint @ EscrowError::InvalidAta,
        constraint = beneficiary_ata.owner == escrow.beneficiary @ EscrowError::InvalidAta,
    )]
    pub beneficiary_ata: Account<'info, TokenAccount>,
    #[account(
        mut,
        constraint = depositor.key() == escrow.depositor @ EscrowError::NotDepositor,
    )]
    pub depositor: Signer<'info>,
    #[account(
        constraint = beneficiary.key() == escrow.beneficiary @ EscrowError::NotBeneficiary,
    )]
    pub beneficiary: Signer<'info>,
    pub token_program: Program<'info, Token>,
}

/// Contexto de resolución arbitrada — firman árbitro + una parte.
#[derive(Accounts)]
pub struct ArbitratedSettlement<'info> {
    #[account(mut)]
    pub escrow: Account<'info, Escrow>,
    #[account(
        mut,
        constraint = vault.key() == escrow.vault @ EscrowError::VaultMismatch,
    )]
    pub vault: Account<'info, TokenAccount>,
    #[account(
        mut,
        constraint = depositor_ata.mint == escrow.mint @ EscrowError::InvalidAta,
        constraint = depositor_ata.owner == escrow.depositor @ EscrowError::InvalidAta,
    )]
    pub depositor_ata: Account<'info, TokenAccount>,
    #[account(
        mut,
        constraint = beneficiary_ata.mint == escrow.mint @ EscrowError::InvalidAta,
        constraint = beneficiary_ata.owner == escrow.beneficiary @ EscrowError::InvalidAta,
    )]
    pub beneficiary_ata: Account<'info, TokenAccount>,
    #[account(mut)]
    pub arbitrator: Signer<'info>,
    pub party: Signer<'info>,
    pub token_program: Program<'info, Token>,
}

// =========================================================================
//  Estado
// =========================================================================

#[account]
pub struct Escrow {
    /// Hash opaco de la referencia del contrato en el backend — seed del PDA.
    pub contract_ref: [u8; 32],
    pub kind: EscrowKind,
    pub depositor: Pubkey,
    pub beneficiary: Pubkey,
    pub arbitrator: Pubkey,
    pub vault: Pubkey,
    pub mint: Pubkey,
    /// Monto pactado en unidades mínimas del mint (USDC: 6 decimales).
    pub amount: u64,
    pub state: EscrowState,
    /// SHA-256 del contrato legal + peritaje check-in.
    pub terms_hash: [u8; 32],
    pub end_ts: i64,
    pub grace_seconds: i64,
    pub timeout_favors: TimeoutParty,
    pub created_at: i64,
    pub bump: u8,
}

impl Escrow {
    pub const SPACE: usize = 8  // discriminator
        + 32                    // contract_ref
        + 1                     // kind
        + 32 * 3                // depositor, beneficiary, arbitrator
        + 32 * 2                // vault, mint
        + 8                     // amount
        + 1                     // state
        + 32                    // terms_hash
        + 8                     // end_ts
        + 8                     // grace_seconds
        + 1                     // timeout_favors
        + 8                     // created_at
        + 1                     // bump
        + 64; // margen para futuros campos (upgrade-safe)
}

#[derive(AnchorSerialize, AnchorDeserialize, Clone, Copy, PartialEq, Eq)]
pub enum EscrowKind {
    Anticretico,
    GarantiaAlquiler,
    ArrasVenta,
}

#[derive(AnchorSerialize, AnchorDeserialize, Clone, Copy, PartialEq, Eq, Debug)]
pub enum EscrowState {
    Created,
    Funded,
    Active,
    Disputed,
    Released,
    Refunded,
    Resolved,
}

#[derive(AnchorSerialize, AnchorDeserialize, Clone, Copy, PartialEq, Eq)]
pub enum TimeoutParty {
    Depositor,
    Beneficiary,
}

#[derive(AnchorSerialize, AnchorDeserialize, Clone, Copy, PartialEq, Eq)]
pub enum SettlementPath {
    Mutual,
    Timeout,
    Arbitration,
}

// =========================================================================
//  Eventos
// =========================================================================

#[event]
pub struct EscrowCreated {
    pub escrow: Pubkey,
    pub contract_ref: [u8; 32],
    pub kind: EscrowKind,
    pub depositor: Pubkey,
    pub beneficiary: Pubkey,
    pub amount: u64,
    pub end_ts: i64,
}

#[event]
pub struct EscrowFunded {
    pub escrow: Pubkey,
    pub amount: u64,
}

#[event]
pub struct EscrowActivated {
    pub escrow: Pubkey,
}

#[event]
pub struct EscrowSettled {
    pub escrow: Pubkey,
    pub to_depositor: u64,
    pub to_beneficiary: u64,
    pub path: SettlementPath,
}

#[event]
pub struct EscrowRefunded {
    pub escrow: Pubkey,
    pub amount: u64,
}

#[event]
pub struct DisputeOpened {
    pub escrow: Pubkey,
    pub opened_by: Pubkey,
    pub evidence_hash: [u8; 32],
}

#[event]
pub struct DisputeResolvedEvent {
    pub escrow: Pubkey,
    pub resolution_hash: [u8; 32],
}

// =========================================================================
//  Errores
// =========================================================================

#[error_code]
pub enum EscrowError {
    #[msg("El monto debe ser mayor a cero")]
    ZeroAmount,
    #[msg("La fecha de fin debe estar en el futuro")]
    EndInPast,
    #[msg("Período de gracia inválido")]
    InvalidGrace,
    #[msg("Depositante y beneficiario no pueden ser la misma cuenta")]
    SameParties,
    #[msg("Estado del escrow inválido para esta operación")]
    InvalidState,
    #[msg("El firmante no es el depositante")]
    NotDepositor,
    #[msg("El firmante no es el beneficiario")]
    NotBeneficiary,
    #[msg("El firmante no es el árbitro designado")]
    NotArbitrator,
    #[msg("El firmante no es parte del escrow")]
    NotAParty,
    #[msg("El firmante no es la parte favorecida por el timeout")]
    NotFavoredParty,
    #[msg("Aún no vence el plazo — end_ts + gracia no alcanzado")]
    TooEarly,
    #[msg("El vault no corresponde a este escrow")]
    VaultMismatch,
    #[msg("Token account inválida para este escrow")]
    InvalidAta,
    #[msg("Puntos básicos deben estar entre 0 y 10.000")]
    InvalidBps,
    #[msg("Desbordamiento aritmético")]
    Overflow,
}
