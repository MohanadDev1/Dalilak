<?php

use Illuminate\Support\Facades\Schedule;

/**
 * R07 Single Authoritative Local Laravel Scheduler (replaces all 4 Vercel Cron jobs).
 *
 * Operating requirements (recorded in recovery/STATUS.md):
 * - Run ONE scheduler supervisor (`* * * * * php artisan schedule:run`) per environment.
 * - NEVER run legacy Vercel Cron endpoints and the Laravel Scheduler simultaneously against
 *   the same PostgreSQL database.
 * - All 4 jobs use UTC timezone, `withoutOverlapping(15)`, and `onOneServer()` (with Redis cache
 *   lock in multi-node production).
 * - `DALILAK_DEADLINE_JOB_CRON` defaults to `0 6 * * *` (06:00 UTC daily parity with vercel.json,
 *   which covers the default 24h `reminder_before_hours` window); if an operator configures
 *   `reminder_before_hours < 24`, override `DALILAK_DEADLINE_JOB_CRON="0 * * * *"` (hourly) —
 *   deduplication in `request_deadline_reminders` guarantees zero duplicate notifications.
 */
$deadlineCron = trim((string) env('DALILAK_DEADLINE_JOB_CRON', '0 6 * * *'));
if ($deadlineCron === '' || count(preg_split('/\s+/', $deadlineCron) ?: []) !== 5) {
    $deadlineCron = '0 6 * * *';
}

Schedule::command('dalilak:jobs:cancel-expired-requests --source=scheduler')
    ->cron('0 3 * * *')
    ->timezone('UTC')
    ->withoutOverlapping(15)
    ->onOneServer();

Schedule::command('dalilak:jobs:process-identity-screening --source=scheduler')
    ->cron('0 4 * * *')
    ->timezone('UTC')
    ->withoutOverlapping(15)
    ->onOneServer();

Schedule::command('dalilak:jobs:process-transaction-deadlines --source=scheduler')
    ->cron($deadlineCron)
    ->timezone('UTC')
    ->withoutOverlapping(15)
    ->onOneServer();

Schedule::command('dalilak:jobs:reconcile-trust-enforcement --source=scheduler')
    ->cron('0 7 * * *')
    ->timezone('UTC')
    ->withoutOverlapping(15)
    ->onOneServer();
