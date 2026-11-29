import {
  Body,
  Controller,
  Get,
  Header,
  HttpCode,
  HttpStatus,
  Post,
  Query,
} from '@nestjs/common';

import { EmailVerificationService } from './email-verification.service.js';
import { VerifyEmailDto } from './dto/verify-email.dto.js';
import { ResendVerificationDto } from './dto/resend-verification.dto.js';

@Controller('email-verification')
export class EmailVerificationController {
  constructor(
    private readonly service: EmailVerificationService,
  ) {}

  @Get('confirm')
  @Header('Content-Type', 'text/html; charset=utf-8')
  confirmationPage() {
    return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>NexaLedger Email Verification</title>
<style>
body{font-family:system-ui;background:#10131b;color:#fff;
display:grid;place-items:center;min-height:100vh;margin:0}
main{max-width:420px;padding:32px;background:#1b2130;
border-radius:16px;text-align:center}
button{padding:12px 24px;border:0;border-radius:8px;
background:#5b8cff;color:white;font-weight:600}
p{color:#c4cad6;line-height:1.6}
</style>
</head>
<body>
<main>
<h2>NexaLedger</h2>
<h3>Verify your email</h3>
<p>Press the button below to activate your account.</p>
<button id="verify">Confirm email</button>
<p id="result"></p>
</main>
<script>
const button = document.getElementById('verify');
const result = document.getElementById('result');
const token = new URLSearchParams(location.hash.slice(1)).get('token');

button.addEventListener('click', async () => {
  if (!token) {
    result.textContent = 'Verification token is missing.';
    return;
  }

  button.disabled = true;
  result.textContent = 'Verifying...';

  try {
    const response = await fetch('/email-verification/verify', {
      method: 'POST',
      headers: {'Content-Type': 'application/json'},
      body: JSON.stringify({token})
    });

    const data = await response.json();

    if (!response.ok) {
      throw new Error(data.message || 'Verification failed');
    }

    result.textContent = 'Email verified. Your account is now active.';
    history.replaceState(null, '', location.pathname);
  } catch (error) {
    result.textContent = error.message || 'Verification failed.';
    button.disabled = false;
  }
});
</script>
</body>
</html>`;
  }

  @Post('verify')
  @HttpCode(HttpStatus.OK)
  async verify(@Body() dto: VerifyEmailDto) {
    await this.service.verify(dto.token);

    return {
      message: 'Email verified successfully',
    };
  }

  @Post('resend')
  @HttpCode(HttpStatus.OK)
  async resend(@Body() dto: ResendVerificationDto) {
    return this.service.resend(dto.email);
  }
}