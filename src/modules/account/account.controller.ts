import {
  Body,
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';

import { UserRole } from '../../generated/prisma/client.js';

import { Roles } from '../../common/decorators/roles.decorator.js';
import { RolesGuard } from '../../common/guards/roles.guard.js';
import { JwtAuthGuard } from '../authentication/guards/jwt-auth.guard.js';
import { AccountService } from './account.service.js';
import { CreateAccountDto } from './dto/create-account.dto.js';
import { FindAccountsDto } from './dto/find-accounts.dto.js';
import { UpdateAccountMetadataDto } from './dto/update-account-metadata.dto.js';
import { UpdateAccountStatusDto } from './dto/update-account-status.dto.js';

@Controller('accounts')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(UserRole.ADMIN)
export class AccountController {
  constructor(private readonly accountService: AccountService) {}

  @Post()
  create(@Body() dto: CreateAccountDto) {
    return this.accountService.createSystemAccount(dto);
  }

  @Get()
  findAll(@Query() query: FindAccountsDto) {
    return this.accountService.findAll(query);
  }

  @Get(':id')
  findById(@Param('id', ParseUUIDPipe) id: string) {
    return this.accountService.findById(id);
  }

  @Patch(':id/metadata')
  updateMetadata(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateAccountMetadataDto,
  ) {
    return this.accountService.updateMetadata(id, dto);
  }

  @Patch(':id/status')
  updateStatus(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateAccountStatusDto,
  ) {
    return this.accountService.updateStatus(id, dto.status);
  }
}