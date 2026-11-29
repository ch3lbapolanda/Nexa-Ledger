
import { Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PrismaService } from '../../database/prisma.service.js';

import {
  DevelopmentVerificationAdapter,
  EmailVerificationAdapter,
  ResendVerificationAdapter,
} from './email-verification.adapter.js';

import { EmailVerificationController } from './email-verification.controller.js';
import { EmailVerificationService } from './email-verification.service.js';

@Module({
  controllers: [EmailVerificationController],
  providers: [
    DevelopmentVerificationAdapter,
    ResendVerificationAdapter,
    {
      provide: EmailVerificationAdapter,
      useFactory: (
        config: ConfigService,
        developmentAdapter: DevelopmentVerificationAdapter,
        resendAdapter: ResendVerificationAdapter,
      ) => {
        const environment = config.get<string>('NODE_ENV');

        return environment === 'production'
          ? resendAdapter
          : developmentAdapter;
      },
      inject: [
        ConfigService,
        DevelopmentVerificationAdapter,
        ResendVerificationAdapter,
      ],
    },
    EmailVerificationService,
  ],
  exports: [EmailVerificationService],
})
export class EmailVerificationModule {}
