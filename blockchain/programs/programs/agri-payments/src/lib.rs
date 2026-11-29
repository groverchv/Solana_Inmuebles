use anchor_lang::prelude::*;
use anchor_spl::token::{self, Token, TokenAccount, Transfer};

declare_id!("GNUk7Tkk2cYwkAtdiQXvKtjZ1aL8KRRV3HM4mXox3tu7");

/// Recibos de pago inmutables vinculados a contratos.
///
/// Dos modalidades:
///   - Pago on-chain en USDC: la transferencia y el recibo son la misma
///     transacción atómica — el dinero y la prueba son una sola cosa.
///   - Pago off-chain (QR/efectivo/transferencia): el pagador reporta y
///     el receptor confirma — el recibo muestra honestamente su estado.
///
/// El historial de recibos confirmados de una wallet es un historial
/// crediticio verificable y portable, legible sin permiso de la plataforma.
#[program]
pub mod agri_payments {
    use super::*;

    /// Pago de mensualidad/período en USDC: transfiere al receptor Y crea
    /// el recibo confirmado en una sola transacción atómica.
    pub fn pay_usdc(
        ctx: Context<PayUsdc>,
        contract_ref: [u8; 32],
        period: u64,
        amount: u64,
    ) -> Result<()> {
        require!(amount > 0, PaymentsError::ZeroAmount);

        token::transfer(ctx.accounts.transfer_ctx(), amount)?;

        let receipt = &mut ctx.accounts.receipt;
        let clock = Clock::get()?;
        receipt.contract_ref = contract_ref;
        receipt.payer = ctx.accounts.payer.key();
        receipt.recipient = ctx.accounts.recipient.key();
        receipt.amount = amount;
        receipt.period = period;
        receipt.method = PaymentMethod::OnchainUsdc;
        receipt.state = ReceiptState::Confirmed;
        receipt.created_at = clock.unix_timestamp;
        receipt.confirmed_at = clock.unix_timestamp;
        receipt.bump = ctx.bumps.receipt;

        emit!(PaymentRecorded {
            receipt: receipt.key(),
            contract_ref,
            payer: receipt.payer,
            recipient: receipt.recipient,
            amount,
            period,
            method: PaymentMethod::OnchainUsdc,
        });
        Ok(())
    }

    /// Reporta un pago realizado off-chain (QR Bolivia, efectivo,
    /// transferencia bancaria). Nace en estado Reported — solo se vuelve
    /// evidencia firme cuando el receptor confirma.
    pub fn report_payment_offchain(
        ctx: Context<ReportPayment>,
        contract_ref: [u8; 32],
        period: u64,
        amount: u64,
        method: PaymentMethod,
    ) -> Result<()> {
        require!(amount > 0, PaymentsError::ZeroAmount);
        require!(
            method != PaymentMethod::OnchainUsdc,
            PaymentsError::WrongMethod
        );

        let receipt = &mut ctx.accounts.receipt;
        let clock = Clock::get()?;
        receipt.contract_ref = contract_ref;
        receipt.payer = ctx.accounts.payer.key();
        receipt.recipient = ctx.accounts.recipient.key();
        receipt.amount = amount;
        receipt.period = period;
        receipt.method = method;
        receipt.state = ReceiptState::Reported;
        receipt.created_at = clock.unix_timestamp;
        receipt.confirmed_at = 0;
        receipt.bump = ctx.bumps.receipt;

        emit!(PaymentRecorded {
            receipt: receipt.key(),
            contract_ref,
            payer: receipt.payer,
            recipient: receipt.recipient,
            amount,
            period,
            method,
        });
        Ok(())
    }

    /// El receptor confirma que recibió el pago off-chain.
    pub fn confirm_payment(ctx: Context<ConfirmPayment>) -> Result<()> {
        let receipt = &mut ctx.accounts.receipt;
        require!(
            receipt.state == ReceiptState::Reported,
            PaymentsError::InvalidState
        );
        require_keys_eq!(
            ctx.accounts.recipient.key(),
            receipt.recipient,
            PaymentsError::NotRecipient
        );

        receipt.state = ReceiptState::Confirmed;
        receipt.confirmed_at = Clock::get()?.unix_timestamp;

        emit!(PaymentConfirmed {
            receipt: receipt.key(),
            confirmed_at: receipt.confirmed_at,
        });
        Ok(())
    }

    /// El receptor disputa un pago reportado que dice no haber recibido.
    /// El recibo queda públicamente marcado como disputado — señal honesta.
    pub fn dispute_payment(ctx: Context<ConfirmPayment>, reason_hash: [u8; 32]) -> Result<()> {
        let receipt = &mut ctx.accounts.receipt;
        require!(
            receipt.state == ReceiptState::Reported,
            PaymentsError::InvalidState
        );
        require_keys_eq!(
            ctx.accounts.recipient.key(),
            receipt.recipient,
            PaymentsError::NotRecipient
        );

        receipt.state = ReceiptState::Disputed;

        emit!(PaymentDisputed {
            receipt: receipt.key(),
            reason_hash,
        });
        Ok(())
    }
}

// =========================================================================
//  Contextos de cuentas
// =========================================================================

#[derive(Accounts)]
#[instruction(contract_ref: [u8; 32], period: u64)]
pub struct PayUsdc<'info> {
    #[account(
        init,
        payer = payer,
        space = PaymentReceipt::SPACE,
        seeds = [b"payment", contract_ref.as_ref(), period.to_le_bytes().as_ref()],
        bump
    )]
    pub receipt: Account<'info, PaymentReceipt>,
    /// Token account del pagador — origen de los fondos.
    #[account(
        mut,
        constraint = payer_ata.owner == payer.key() @ PaymentsError::InvalidAta,
    )]
    pub payer_ata: Account<'info, TokenAccount>,
    /// Token account del receptor — destino de los fondos.
    #[account(
        mut,
        constraint = recipient_ata.owner == recipient.key() @ PaymentsError::InvalidAta,
        constraint = recipient_ata.mint == payer_ata.mint @ PaymentsError::MintMismatch,
    )]
    pub recipient_ata: Account<'info, TokenAccount>,
    /// CHECK: solo se verifica propiedad de la ATA, nunca se leen datos.
    pub recipient: AccountInfo<'info>,
    #[account(mut)]
    pub payer: Signer<'info>,
    pub token_program: Program<'info, Token>,
    pub system_program: Program<'info, System>,
}

impl<'info> PayUsdc<'info> {
    fn transfer_ctx(&self) -> CpiContext<'_, '_, '_, 'info, Transfer<'info>> {
        CpiContext::new(
            self.token_program.to_account_info(),
            Transfer {
                from: self.payer_ata.to_account_info(),
                to: self.recipient_ata.to_account_info(),
                authority: self.payer.to_account_info(),
            },
        )
    }
}

#[derive(Accounts)]
#[instruction(contract_ref: [u8; 32], period: u64)]
pub struct ReportPayment<'info> {
    #[account(
        init,
        payer = payer,
        space = PaymentReceipt::SPACE,
        seeds = [b"payment", contract_ref.as_ref(), period.to_le_bytes().as_ref()],
        bump
    )]
    pub receipt: Account<'info, PaymentReceipt>,
    /// CHECK: solo se almacena la pubkey, nunca se leen datos.
    pub recipient: AccountInfo<'info>,
    #[account(mut)]
    pub payer: Signer<'info>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct ConfirmPayment<'info> {
    #[account(mut)]
    pub receipt: Account<'info, PaymentReceipt>,
    pub recipient: Signer<'info>,
}

// =========================================================================
//  Estado
// =========================================================================

#[account]
pub struct PaymentReceipt {
    /// Hash opaco de la referencia del contrato en el backend.
    pub contract_ref: [u8; 32],
    pub payer: Pubkey,
    pub recipient: Pubkey,
    /// Monto en unidades mínimas del mint o en la unidad off-chain reportada.
    pub amount: u64,
    /// Período del contrato que cubre este pago (ej. mes 1..12).
    pub period: u64,
    pub method: PaymentMethod,
    pub state: ReceiptState,
    pub created_at: i64,
    pub confirmed_at: i64,
    pub bump: u8,
}

impl PaymentReceipt {
    pub const SPACE: usize = 8  // discriminator
        + 32                    // contract_ref
        + 32 * 2                // payer, recipient
        + 8                     // amount
        + 8                     // period
        + 1                     // method
        + 1                     // state
        + 8                     // created_at
        + 8                     // confirmed_at
        + 1                     // bump
        + 32; // margen para futuros campos
}

#[derive(AnchorSerialize, AnchorDeserialize, Clone, Copy, PartialEq, Eq)]
pub enum PaymentMethod {
    OnchainUsdc,
    QrBolivia,
    Cash,
    BankTransfer,
}

#[derive(AnchorSerialize, AnchorDeserialize, Clone, Copy, PartialEq, Eq, Debug)]
pub enum ReceiptState {
    Reported,
    Confirmed,
    Disputed,
}

// =========================================================================
//  Eventos
// =========================================================================

#[event]
pub struct PaymentRecorded {
    pub receipt: Pubkey,
    pub contract_ref: [u8; 32],
    pub payer: Pubkey,
    pub recipient: Pubkey,
    pub amount: u64,
    pub period: u64,
    pub method: PaymentMethod,
}

#[event]
pub struct PaymentConfirmed {
    pub receipt: Pubkey,
    pub confirmed_at: i64,
}

#[event]
pub struct PaymentDisputed {
    pub receipt: Pubkey,
    pub reason_hash: [u8; 32],
}

// =========================================================================
//  Errores
// =========================================================================

#[error_code]
pub enum PaymentsError {
    #[msg("El monto debe ser mayor a cero")]
    ZeroAmount,
    #[msg("Método de pago incorrecto para esta instrucción")]
    WrongMethod,
    #[msg("Estado del recibo inválido para esta operación")]
    InvalidState,
    #[msg("El firmante no es el receptor del pago")]
    NotRecipient,
    #[msg("Token account inválida")]
    InvalidAta,
    #[msg("Las token accounts deben ser del mismo mint")]
    MintMismatch,
}
