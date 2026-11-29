
import { Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { ConfigModule } from '@nestjs/config';
import { ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler';
import Joi from 'joi';

import { AppController } from './app.controller.js';
import { AppService } from './app.service.js';
import { DatabaseModule } from './database/database.module.js';
import { IdentityModule } from './modules/identity/identity.module.js';
import { AuthenticationModule } from './modules/authentication/authentication.module.js';
import { AccountModule } from './modules/account/account.module.js';
import { WalletModule } from './modules/wallet/wallet.module.js';
import { TransactionModule } from './modules/transaction/transaction.module.js';
import { TransferModule } from './modules/transfer/transfer.module.js';
import { EmailVerificationModule } from './modules/email-verification/email-verification.module.js';

@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      envFilePath: '.env',
      validationSchema: Joi.object({
        NODE_ENV: Joi.string()
          .valid('development', 'production', 'test')
          .default('development'),

        PORT: Joi.number()
          .port()
          .default(3000),

        RESEND_API_KEY: Joi.string().when('NODE_ENV', {
        is: 'production',
        then: Joi.required(),
        otherwise: Joi.optional(),
      }),
      
      EMAIL_FROM: Joi.string().when('NODE_ENV', {
        is: 'production',
        then: Joi.required(),
        otherwise: Joi.optional(),
      }),

        DATABASE_URL: Joi.string().required(),

        JWT_SECRET: Joi.string()
          .min(32)
          .required(),

        VERIFICATION_BASE_URL: Joi.string()
          .uri()
          .default('http://localhost:3000'),
      }),
    }),

    ThrottlerModule.forRoot([
      {
        ttl: 60000,
        limit: 100,
      },
    ]),

    DatabaseModule,
    IdentityModule,
    AuthenticationModule,
    AccountModule,
    WalletModule,
    TransactionModule,
    TransferModule,
    EmailVerificationModule,
  ],

  controllers: [AppController],

  providers: [
    AppService,
    {
      provide: APP_GUARD,
      useClass: ThrottlerGuard,
    },
  ],
})
export class AppModule {}
