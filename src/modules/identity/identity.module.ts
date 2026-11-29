import { Module } from '@nestjs/common';

import { IdentityController } from './identity.controller.js';
import { IdentityService } from './identity.service.js';
import { PasswordHasherService } from './password-hasher.service.js';
import { EmailVerificationModule } from '../email-verification/email-verification.module.js';

@Module({
  imports: [EmailVerificationModule],
  controllers: [IdentityController],
  providers: [
    IdentityService,
    PasswordHasherService,
  ],
  exports: [
    IdentityService,
    PasswordHasherService,
  ],
})
export class IdentityModule {}