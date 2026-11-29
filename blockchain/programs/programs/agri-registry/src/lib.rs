use anchor_lang::prelude::*;

declare_id!("8yVqUCdVfgvbnm34u8RAz3UQ3F7KpFdroVqaEhJgAV2h");

/// Programa de registro público verificable de títulos de propiedad.
///
/// Solo se almacenan hashes y referencias opacas — jamás datos personales.
/// La cadena de custody completa queda en el historial de transacciones
/// de la cuenta PDA, legible por cualquiera sin depender de la plataforma.
///
/// Una autoridad global (la plataforma, configurada en `initialize_config`)
/// es la única que puede registrar, transferir y gestionar disputas — la
/// verificación off-chain de documentos precede siempre al anclaje on-chain.
#[program]
pub mod agri_registry {
    use super::*;

    /// Inicializa la configuración global con la autoridad registradora.
    /// Se ejecuta una sola vez al desplegar.
    pub fn initialize_config(ctx: Context<InitializeConfig>) -> Result<()> {
        let config = &mut ctx.accounts.config;
        config.authority = ctx.accounts.authority.key();
        config.bump = ctx.bumps.config;
        Ok(())
    }

    /// Rota la autoridad registradora — solo la autoridad actual.
    /// Permite migración de llaves y paso futuro a multisig.
    pub fn update_authority(ctx: Context<UpdateConfig>, new_authority: Pubkey) -> Result<()> {
        let config = &mut ctx.accounts.config;
        require_keys_neq!(
            new_authority,
            Pubkey::default(),
            RegistryError::InvalidNewAuthority
        );
        let previous = config.authority;
        config.authority = new_authority;

        emit!(AuthorityRotated {
            previous_authority: previous,
            new_authority,
            timestamp: Clock::get()?.unix_timestamp,
        });
        Ok(())
    }

    /// Registra un inmueble con el hash SHA-256 de su documento de título.
    /// Solo la autoridad registradora (que verificó el documento off-chain).
    pub fn register_property(
        ctx: Context<RegisterProperty>,
        property_id: String,
        doc_hash: [u8; 32],
        owner_ref: [u8; 32],
    ) -> Result<()> {
        require!(
            !property_id.is_empty() && property_id.len() <= 32,
            RegistryError::InvalidPropertyId
        );
        let record = &mut ctx.accounts.property_record;
        let clock = Clock::get()?;

        record.authority = ctx.accounts.authority.key();
        record.owner_ref = owner_ref;
        record.doc_hash = doc_hash;
        record.status = PropertyStatus::Verified;
        record.property_id = property_id.clone();
        record.created_at = clock.unix_timestamp;
        record.updated_at = clock.unix_timestamp;
        record.bump = ctx.bumps.property_record;

        emit!(PropertyRegistered {
            property: record.key(),
            property_id,
            doc_hash,
            owner_ref,
            timestamp: clock.unix_timestamp,
        });
        Ok(())
    }

    /// Registra la transferencia de un inmueble a un nuevo propietario.
    /// El hash del nuevo documento reemplaza al anterior; el historial
    /// completo queda en las transacciones pasadas de esta misma cuenta.
    pub fn transfer_property(
        ctx: Context<UpdateProperty>,
        new_owner_ref: [u8; 32],
        new_doc_hash: [u8; 32],
    ) -> Result<()> {
        let record = &mut ctx.accounts.property_record;
        require!(
            record.status == PropertyStatus::Verified,
            RegistryError::PropertyFrozen
        );
        let clock = Clock::get()?;
        let previous_owner = record.owner_ref;

        record.owner_ref = new_owner_ref;
        record.doc_hash = new_doc_hash;
        record.updated_at = clock.unix_timestamp;

        emit!(PropertyTransferred {
            property: record.key(),
            previous_owner_ref: previous_owner,
            new_owner_ref,
            new_doc_hash,
            timestamp: clock.unix_timestamp,
        });
        Ok(())
    }

    /// Marca el inmueble en disputa — congela transferencias hasta resolución.
    /// La evidencia (hash) queda pública e inmutable.
    pub fn flag_dispute(ctx: Context<UpdateProperty>, evidence_hash: [u8; 32]) -> Result<()> {
        let record = &mut ctx.accounts.property_record;
        require!(
            record.status == PropertyStatus::Verified,
            RegistryError::AlreadyInDispute
        );
        let clock = Clock::get()?;

        record.status = PropertyStatus::InDispute;
        record.updated_at = clock.unix_timestamp;

        emit!(DisputeFlagged {
            property: record.key(),
            evidence_hash,
            timestamp: clock.unix_timestamp,
        });
        Ok(())
    }

    /// Resuelve la disputa y devuelve el inmueble a estado verificado.
    pub fn resolve_dispute(ctx: Context<UpdateProperty>, resolution_hash: [u8; 32]) -> Result<()> {
        let record = &mut ctx.accounts.property_record;
        require!(
            record.status == PropertyStatus::InDispute,
            RegistryError::NotInDispute
        );
        let clock = Clock::get()?;

        record.status = PropertyStatus::Verified;
        record.updated_at = clock.unix_timestamp;

        emit!(DisputeResolved {
            property: record.key(),
            resolution_hash,
            timestamp: clock.unix_timestamp,
        });
        Ok(())
    }
}

// =========================================================================
//  Contextos de cuentas
// =========================================================================

#[derive(Accounts)]
pub struct InitializeConfig<'info> {
    #[account(
        init,
        payer = authority,
        space = Config::SPACE,
        seeds = [b"config"],
        bump
    )]
    pub config: Account<'info, Config>,
    #[account(mut)]
    pub authority: Signer<'info>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct UpdateConfig<'info> {
    #[account(
        mut,
        seeds = [b"config"],
        bump = config.bump,
        has_one = authority @ RegistryError::UnauthorizedAuthority,
    )]
    pub config: Account<'info, Config>,
    pub authority: Signer<'info>,
}

#[derive(Accounts)]
#[instruction(property_id: String)]
pub struct RegisterProperty<'info> {
    #[account(
        seeds = [b"config"],
        bump = config.bump,
        has_one = authority @ RegistryError::UnauthorizedAuthority,
    )]
    pub config: Account<'info, Config>,
    #[account(
        init,
        payer = authority,
        space = PropertyRecord::space(&property_id),
        seeds = [b"property", property_id.as_bytes()],
        bump
    )]
    pub property_record: Account<'info, PropertyRecord>,
    #[account(mut)]
    pub authority: Signer<'info>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct UpdateProperty<'info> {
    #[account(
        seeds = [b"config"],
        bump = config.bump,
        has_one = authority @ RegistryError::UnauthorizedAuthority,
    )]
    pub config: Account<'info, Config>,
    #[account(mut)]
    pub property_record: Account<'info, PropertyRecord>,
    pub authority: Signer<'info>,
}

// =========================================================================
//  Estado
// =========================================================================

#[account]
pub struct Config {
    /// Autoridad registradora global — la plataforma.
    pub authority: Pubkey,
    pub bump: u8,
}

impl Config {
    pub const SPACE: usize = 8 + 32 + 1;
}

#[account]
pub struct PropertyRecord {
    /// Autoridad registradora que creó el registro.
    pub authority: Pubkey,
    /// Hash opaco de la referencia del propietario — NO datos personales.
    pub owner_ref: [u8; 32],
    /// SHA-256 del documento de título vigente.
    pub doc_hash: [u8; 32],
    /// Estado del registro.
    pub status: PropertyStatus,
    /// ID de negocio del inmueble (ej. "INM-123") — seed del PDA.
    pub property_id: String,
    pub created_at: i64,
    pub updated_at: i64,
    pub bump: u8,
}

impl PropertyRecord {
    pub fn space(property_id: &str) -> usize {
        8 + // discriminator
        32 + // authority
        32 + // owner_ref
        32 + // doc_hash
        1 + // status enum
        4 + property_id.len() + // string prefix + contenido
        8 + // created_at
        8 + // updated_at
        1 // bump
    }
}

#[derive(AnchorSerialize, AnchorDeserialize, Clone, PartialEq, Eq, Copy)]
pub enum PropertyStatus {
    Verified,
    InDispute,
}

// =========================================================================
//  Eventos
// =========================================================================

#[event]
pub struct AuthorityRotated {
    pub previous_authority: Pubkey,
    pub new_authority: Pubkey,
    pub timestamp: i64,
}

#[event]
pub struct PropertyRegistered {
    pub property: Pubkey,
    pub property_id: String,
    pub doc_hash: [u8; 32],
    pub owner_ref: [u8; 32],
    pub timestamp: i64,
}

#[event]
pub struct PropertyTransferred {
    pub property: Pubkey,
    pub previous_owner_ref: [u8; 32],
    pub new_owner_ref: [u8; 32],
    pub new_doc_hash: [u8; 32],
    pub timestamp: i64,
}

#[event]
pub struct DisputeFlagged {
    pub property: Pubkey,
    pub evidence_hash: [u8; 32],
    pub timestamp: i64,
}

#[event]
pub struct DisputeResolved {
    pub property: Pubkey,
    pub resolution_hash: [u8; 32],
    pub timestamp: i64,
}

// =========================================================================
//  Errores
// =========================================================================

#[error_code]
pub enum RegistryError {
    #[msg("El ID de inmueble debe tener entre 1 y 32 caracteres")]
    InvalidPropertyId,
    #[msg("El inmueble está en disputa — transferencias congeladas")]
    PropertyFrozen,
    #[msg("El inmueble ya está marcado en disputa")]
    AlreadyInDispute,
    #[msg("El inmueble no está en disputa")]
    NotInDispute,
    #[msg("La autoridad firmante no es la registradora configurada")]
    UnauthorizedAuthority,
    #[msg("La nueva autoridad no puede ser la cuenta por defecto")]
    InvalidNewAuthority,
}
