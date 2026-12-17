<?php

namespace App\Logging;

use App\Support\TelemetryScrubber;
use Illuminate\Log\Logger;
use Monolog\LogRecord;

final class SanitizeLogTap
{
    public function __invoke(Logger $logger): void
    {
        $monolog = $logger->getLogger();
        if (! method_exists($monolog, 'pushProcessor')) {
            return;
        }

        $monolog->pushProcessor(static function (LogRecord $record): LogRecord {
            return $record->with(
                message: TelemetryScrubber::scrubText($record->message, 1000),
                context: TelemetryScrubber::sanitizeArray($record->context),
                extra: TelemetryScrubber::sanitizeArray($record->extra),
            );
        });
    }
}
