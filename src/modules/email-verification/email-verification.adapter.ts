
import {
  Injectable,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

export abstract class EmailVerificationAdapter {
  abstract createVerificationUrl(token: string): string;

  /**
   * Returns a preview URL only in development.
   * Production sends the email and returns undefined.
   */
  abstract sendVerificationEmail(
    email: string,
    verificationUrl: string,
  ): Promise<string | undefined>;
}

@Injectable()
export class DevelopmentVerificationAdapter
  implements EmailVerificationAdapter
{
  constructor(private readonly config: ConfigService) {}

  createVerificationUrl(token: string): string {
    const baseUrl =
      this.config.get<string>('VERIFICATION_BASE_URL') ??
      'http://localhost:3000';

    return `${baseUrl.replace(/\/$/, '')}/email-verification/confirm#token=${encodeURIComponent(token)}`;
  }

  async sendVerificationEmail(
    _email: string,
    verificationUrl: string,
  ): Promise<string> {
    // Development does not send real email.
    // Return the URL so it can be tested locally.
    return verificationUrl;
  }
}

@Injectable()
export class ResendVerificationAdapter
  implements EmailVerificationAdapter
{
  constructor(private readonly config: ConfigService) {}

  createVerificationUrl(token: string): string {
    const baseUrl =
      this.config.get<string>('VERIFICATION_BASE_URL')!;

    return `${baseUrl.replace(/\/$/, '')}/email-verification/confirm#token=${encodeURIComponent(token)}`;
  }

  private escapeHtml(value: string): string {
    return value
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#039;');
  }

  async sendVerificationEmail(
    email: string,
    verificationUrl: string,
  ): Promise<undefined> {
    const apiKey = this.config.get<string>('RESEND_API_KEY');
    const from = this.config.get<string>('EMAIL_FROM');

    if (!apiKey || !from) {
      throw new ServiceUnavailableException(
        'Email delivery is not configured',
      );
    }

    const safeUrl = this.escapeHtml(verificationUrl);

    const html = `
      <!doctype html>
      <html lang="en">
        <body style="font-family:Arial,sans-serif;color:#1f2937;line-height:1.6">
          <h2>NexaLedger</h2>
          <p>Thank you for registering.</p>
          <p>Please verify your email address by clicking the button below.</p>
          <p>
            <a
              href="${safeUrl}"
              style="display:inline-block;padding:12px 20px;background:#2563eb;color:#ffffff;text-decoration:none;border-radius:8px"
            >
              Verify Email
            </a>
          </p>
          <p>This verification link expires in 30 minutes.</p>
          <p>If you did not create this account, you can ignore this email.</p>
        </body>
      </html>
    `;

    const text = [
      'NexaLedger Email Verification',
      '',
      'Thank you for registering.',
      'Verify your email using this link:',
      verificationUrl,
      '',
      'This verification link expires in 30 minutes.',
      'If you did not create this account, you can ignore this email.',
    ].join('\n');

    try {
      const response = await fetch(
        'https://api.resend.com/emails',
        {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${apiKey}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            from,
            to: [email],
            subject: 'Verify your NexaLedger email',
            html,
            text,
          }),
          signal: AbortSignal.timeout(10_000),
        },
      );

      if (!response.ok) {
        // Do not expose provider response or API key to clients.
        throw new Error(`Resend returned HTTP ${response.status}`);
      }
    } catch {
      throw new ServiceUnavailableException(
        'Unable to send verification email. Please try again later.',
      );
    }

    return undefined;
  }
}
