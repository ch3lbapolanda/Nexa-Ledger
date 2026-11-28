import { createHash, randomUUID } from 'node:crypto';
import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';

import { PrismaService } from '../../database/prisma.service.js';

import {
  AccountNormalBalance,
  AccountStatus,
  AccountType,
  JournalLineSide,
  Prisma,
  TransactionType,
  WalletStatus,
} from '../../generated/prisma/client.js';

import { AuditService } from '../audit/audit.service.js';
import {
  AUDIT_ACTIONS,
  AUDIT_ENTITY_TYPES,
} from '../audit/audit.constants.js';
import { IdempotencyService } from '../idempotency/idempotency.service.js';
import { LedgerService } from '../ledger/ledger.service.js';
import { TransactionService } from '../transaction/transaction.service.js';

type TransferTransaction = Prisma.TransactionClient;

export interface CreateTransferInput {
  receiverWalletId: string;
  amount: bigint;
  idempotencyKey: string;
  description: string;
}

@Injectable()
export class TransferService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly ledgerService: LedgerService,
    private readonly transactionService: TransactionService,
    private readonly auditService: AuditService,
    private readonly idempotencyService: IdempotencyService,
  ) {}

  async create(userId: string, input: CreateTransferInput) {
    this.validateInput(input);

    const normalizedInput: CreateTransferInput = {
      ...input,
      receiverWalletId: input.receiverWalletId.trim().toLowerCase(),
      idempotencyKey: input.idempotencyKey.trim(),
      description: input.description.trim(),
    };

    const senderWallet = await this.prisma.wallet.findUnique({
      where: { userId },
      select: { id: true },
    });

    if (!senderWallet) {
      throw new NotFoundException('Sender wallet not found');
    }

    if (senderWallet.id === normalizedInput.receiverWalletId) {
      throw new BadRequestException(
        'Cannot transfer to the same wallet',
      );
    }

    const requestHash = this.createRequestHash(normalizedInput);

    return this.prisma.$transaction((tx) =>
      this.executeTransfer(
        tx,
        userId,
        senderWallet.id,
        normalizedInput,
        requestHash,
      ),
    );
  }

  private async executeTransfer(
    tx: TransferTransaction,
    userId: string,
    senderWalletId: string,
    input: CreateTransferInput,
    requestHash: string,
  ) {
    const walletIds = [
      senderWalletId,
      input.receiverWalletId,
    ].sort();

    // Lock kedua wallet dengan urutan deterministik.
    const lockedWallets = await tx.$queryRaw<
      Array<{ id: string }>
    >`
      SELECT id
      FROM wallets
      WHERE id IN (${Prisma.join(walletIds)})
      ORDER BY id
      FOR UPDATE
    `;

    if (lockedWallets.length !== 2) {
      throw new NotFoundException('One or more wallets not found');
    }

    // Idempotency generik menjadi sumber utama pemeriksaan request.
    const claim = await this.idempotencyService.claim(tx, {
      scope: `TRANSFER:${senderWalletId}`,
      key: input.idempotencyKey,
      requestHash,
    });

    if (claim.kind === 'REPLAY') {
      if (claim.resourceType !== 'TRANSFER') {
        throw new ConflictException(
          'Idempotency resource type mismatch',
        );
      }

      const existing = await tx.transfer.findUnique({
        where: { id: claim.resourceId },
        include: { transaction: true },
      });

      if (!existing || existing.senderWalletId !== senderWalletId) {
        throw new ConflictException(
          'Idempotency resource could not be resolved',
        );
      }

      return this.serialize(existing);
    }

    const wallets = await tx.wallet.findMany({
      where: {
        id: { in: walletIds },
      },
      include: {
        account: true,
      },
    });

    const sender = wallets.find(
      (wallet) => wallet.id === senderWalletId,
    );

    const receiver = wallets.find(
      (wallet) => wallet.id === input.receiverWalletId,
    );

    if (!sender || !receiver) {
      throw new NotFoundException('Wallet not found');
    }

    if (sender.userId !== userId) {
      throw new BadRequestException(
        'Invalid sender wallet ownership',
      );
    }

    if (
      sender.status !== WalletStatus.ACTIVE ||
      receiver.status !== WalletStatus.ACTIVE
    ) {
      throw new BadRequestException(
        'Both wallets must be active',
      );
    }

    if (sender.currency !== receiver.currency) {
      throw new BadRequestException(
        'Wallet currencies do not match',
      );
    }

    if (sender.currency !== 'IDR') {
      throw new BadRequestException(
        'Only IDR transfers are supported',
      );
    }

    const senderAccount = sender.account;
    const receiverAccount = receiver.account;

    if (!senderAccount || !receiverAccount) {
      throw new BadRequestException(
        'One or more wallets have no ledger account',
      );
    }

    for (const account of [senderAccount, receiverAccount]) {
      if (
        account.status !== AccountStatus.ACTIVE ||
        account.type !== AccountType.LIABILITY ||
        account.normalBalance !== AccountNormalBalance.CREDIT
      ) {
        throw new BadRequestException(
          'Wallet ledger account is invalid or inactive',
        );
      }
    }

    const reference = `TRF-${randomUUID()}`;
    const description = input.description;

    // 1. Buat journal draft.
    const journal = await this.ledgerService.createDraft(tx, {
      reference,
      description,
      lines: [
        {
          accountId: senderAccount.id,
          side: JournalLineSide.DEBIT,
          amount: input.amount,
        },
        {
          accountId: receiverAccount.id,
          side: JournalLineSide.CREDIT,
          amount: input.amount,
        },
      ],
    });

    // 2. Posting journal dan update saldo.
    await this.ledgerService.postJournal(tx, journal.id);

    // 3. Buat financial transaction.
    const transaction = await this.transactionService.create(tx, {
      reference,
      type: TransactionType.TRANSFER,
      amount: input.amount,
      currency: sender.currency,
      description,
      journalEntryId: journal.id,
    });

    // 4. Simpan detail transfer.
    const transfer = await tx.transfer.create({
      data: {
        transactionId: transaction.id,
        senderWalletId: sender.id,
        receiverWalletId: receiver.id,

        // Dipertahankan sementara untuk kompatibilitas.
        idempotencyKey: input.idempotencyKey,
        requestHash,
      },
      include: {
        transaction: true,
      },
    });

    // 5. Catat audit dalam transaksi database yang sama.
    await this.auditService.create(tx, {
      actorId: userId,
      action: AUDIT_ACTIONS.TRANSFER_COMPLETED,
      entityType: AUDIT_ENTITY_TYPES.TRANSFER,
      entityId: transfer.id,
      metadata: {
        transactionId: transaction.id,
        senderWalletId: sender.id,
        receiverWalletId: receiver.id,
        amount: input.amount.toString(),
        currency: sender.currency,
      },
    });

    // 6. Tandai idempotency selesai dalam transaksi yang sama.
    await this.idempotencyService.complete(
      tx,
      claim.recordId,
      'TRANSFER',
      transfer.id,
    );

    return this.serialize(transfer);
  }

  private createRequestHash(
    input: CreateTransferInput,
  ): string {
    const canonicalRequest = JSON.stringify({
      receiverWalletId: input.receiverWalletId,
      amount: input.amount.toString(),
      currency: 'IDR',
      description: input.description,
    });

    return createHash('sha256')
      .update(canonicalRequest)
      .digest('hex');
  }

  private serialize<T extends {
    transaction: { amount: bigint };
  }>(transfer: T) {
    return {
      ...transfer,
      transaction: {
        ...transfer.transaction,
        amount: transfer.transaction.amount.toString(),
      },
    };
  }

  private validateInput(input: CreateTransferInput): void {
    if (!input.receiverWalletId?.trim()) {
      throw new BadRequestException(
        'Receiver wallet ID is required',
      );
    }

    if (input.amount <= 0n) {
      throw new BadRequestException(
        'Transfer amount must be positive',
      );
    }

    if (input.amount > 9223372036854775807n) {
      throw new BadRequestException(
        'Transfer amount exceeds the supported limit',
      );
    }

    if (
      !input.idempotencyKey?.trim() ||
      input.idempotencyKey.trim().length > 100
    ) {
      throw new BadRequestException(
        'Idempotency key must contain 1-100 characters',
      );
    }

    if (!input.description?.trim()) {
      throw new BadRequestException(
        'Transfer description is required',
      );
    }

    if (input.description.trim().length > 255) {
      throw new BadRequestException(
        'Transfer description must not exceed 255 characters',
      );
    }
  }
}
