<?php

namespace App\Mail;

use Illuminate\Bus\Queueable;
use Illuminate\Mail\Mailable;
use Illuminate\Mail\Mailables\Content;
use Illuminate\Mail\Mailables\Envelope;
use Illuminate\Queue\SerializesModels;

final class OtpCodeMail extends Mailable
{
    use Queueable, SerializesModels;

    public function __construct(
        public readonly string $otpCode,
        public readonly string $purpose,
        public readonly string $localeCode,
        public readonly int $expiryMinutes,
    ) {}

    public function envelope(): Envelope
    {
        $en = $this->localeCode === 'en';
        $subject = match ($this->purpose) {
            'recovery' => $en
                ? 'Dalilak Password Recovery Verification Code'
                : 'رمز استعادة كلمة المرور في دليلك',
            default => $en
                ? 'Dalilak Account Verification Code'
                : 'رمز تفعيل حسابك في دليلك',
        };

        return new Envelope(subject: $subject);
    }

    public function content(): Content
    {
        $en = $this->localeCode === 'en';
        $body = $en
            ? "Your Dalilak verification code is {$this->otpCode}. It expires in {$this->expiryMinutes} minutes. Never share this code with anyone."
            : "رمز التحقق الخاص بك في دليلك هو {$this->otpCode}. صالح لمدة {$this->expiryMinutes} دقائق. لا تشارك هذا الرمز مع أي شخص.";

        return new Content(text: 'emails.otp-plain', with: ['bodyText' => $body]);
    }
}
