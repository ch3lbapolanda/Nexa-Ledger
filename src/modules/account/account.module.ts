import { Module } from '@nestjs/common';

import { CommonModule } from '../../common/common.module.js';
import { AuthenticationModule } from '../authentication/authentication.module.js';
import { AccountController } from './account.controller.js';
import { AccountService } from './account.service.js';

@Module({
  imports: [AuthenticationModule, CommonModule],
  controllers: [AccountController],
  providers: [AccountService],
  exports: [AccountService],
})
export class AccountModule {}