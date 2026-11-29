import {
  Injectable,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

export abstract class EmailVerificationAdapter {
  abstract createVerificationUrl(token: string): string;
}

@Injectable()
export class DevelopmentVerificationAdapter
  implements EmailVerificationAdapter
{
  constructor(private readonly config: ConfigService) {}

  createVerificationUrl(token: string): string {
    if (this.config.get<string>('NODE_ENV') !== 'development') {
      throw new ServiceUnavailableException(
        'Email verification delivery is not configured',
      );
    }

    const baseUrl =
      this.config.get<string>('VERIFICATION_BASE_URL') ??
      'http://localhost:3000';

    return `${baseUrl.replace(/\/$/, '')}/email-verification/confirm#token=${encodeURIComponent(token)}`;
  }
}