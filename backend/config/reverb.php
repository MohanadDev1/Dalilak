<?php

return [

    'default' => env('REVERB_SERVER', 'reverb'),

    'servers' => [

        'reverb' => [
            'host' => env('REVERB_SERVER_HOST', '127.0.0.1'),
            'port' => (int) env('REVERB_SERVER_PORT', 8080),
            'path' => env('REVERB_SERVER_PATH', ''),
            'hostname' => env('REVERB_HOST', '127.0.0.1'),
            'options' => [
                'tls' => [],
            ],
            'max_request_size' => (int) env('REVERB_MAX_REQUEST_SIZE', 10_000),
            'scaling' => [
                'enabled' => filter_var(env('REVERB_SCALING_ENABLED', false), FILTER_VALIDATE_BOOLEAN),
                'channel' => env('REVERB_SCALING_CHANNEL', 'reverb'),
                'server' => [
                    'url' => env('REDIS_URL'),
                    'host' => env('REDIS_HOST', '127.0.0.1'),
                    'port' => env('REDIS_PORT', '6379'),
                    'username' => env('REDIS_USERNAME'),
                    'password' => env('REDIS_PASSWORD'),
                    'database' => env('REDIS_DB', '0'),
                    'timeout' => (int) env('REDIS_TIMEOUT', 60),
                ],
            ],
            'pulse_ingest_interval' => (int) env('REVERB_PULSE_INGEST_INTERVAL', 15),
            'telescope_ingest_interval' => (int) env('REVERB_TELESCOPE_INGEST_INTERVAL', 15),
        ],

    ],

    'apps' => [

        'provider' => 'config',

        'apps' => [
            [
                'key' => env('REVERB_APP_KEY', 'dalilak-local-reverb-key'),
                'secret' => env('REVERB_APP_SECRET', 'dalilak-local-reverb-secret'),
                'app_id' => env('REVERB_APP_ID', 'dalilak-local-app'),
                'options' => [
                    'host' => env('REVERB_HOST', '127.0.0.1'),
                    'port' => (int) env('REVERB_PORT', 8080),
                    'scheme' => env('REVERB_SCHEME', 'http'),
                    'useTLS' => env('REVERB_SCHEME', 'http') === 'https',
                ],
                'allowed_origins' => array_values(array_filter(array_map(
                    'trim',
                    explode(',', (string) env('REVERB_ALLOWED_ORIGINS', 'localhost,127.0.0.1')),
                ))),
                'ping_interval' => (int) env('REVERB_APP_PING_INTERVAL', 60),
                'activity_timeout' => (int) env('REVERB_APP_ACTIVITY_TIMEOUT', 30),
                'max_connections' => env('REVERB_APP_MAX_CONNECTIONS') ? (int) env('REVERB_APP_MAX_CONNECTIONS') : null,
                'max_message_size' => (int) env('REVERB_APP_MAX_MESSAGE_SIZE', 10_000),
                'max_channels_per_connection' => (int) env('REVERB_APP_MAX_CHANNELS_PER_CONNECTION', 1000),
                'accept_client_events_from' => 'none',
                'rate_limiting' => [
                    'enabled' => filter_var(env('REVERB_APP_RATE_LIMITING_ENABLED', false), FILTER_VALIDATE_BOOLEAN),
                    'max_attempts' => (int) env('REVERB_APP_RATE_LIMIT_MAX_ATTEMPTS', 60),
                    'decay_seconds' => (int) env('REVERB_APP_RATE_LIMIT_DECAY_SECONDS', 60),
                    'terminate_on_limit' => filter_var(env('REVERB_APP_RATE_LIMIT_TERMINATE', false), FILTER_VALIDATE_BOOLEAN),
                ],
            ],
        ],

    ],

];
