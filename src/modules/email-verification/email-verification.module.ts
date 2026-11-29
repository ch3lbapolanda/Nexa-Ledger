import { Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

import { PrismaService } from '../../database/prisma.service.js';

import {
  DevelopmentVerificationAdapter,
  EmailVerificationAdapter,
} from './email-verification.adapter.js';

import { EmailVerificationController } from './email-verification.controller.js';
import { EmailVerificationService } from './email-verification.service.js';

@Module({
  controllers: [EmailVerificationController],
  providers: [
    DevelopmentVerificationAdapter,
    {
      provide: EmailVerificationAdapter,
      useFactory: (
        config: ConfigService,
        developmentAdapter: DevelopmentVerificationAdapter,
      ) => {
        

        return developmentAdapter;
      },
      inject: [
        ConfigService,
        DevelopmentVerificationAdapter,
      ],
    },
    EmailVerificationService,
  ],
  exports: [EmailVerificationService],
})
export class EmailVerificationModule {}