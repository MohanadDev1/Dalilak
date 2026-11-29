import * as Sentry from "@sentry/nextjs";

import {
  resolveSentryEnvironment,
  resolveSentryRelease,
  resolveServerSentryDsn,
  scrubSentryEvent,
} from "./src/lib/errors/sentry-config";

const dsn = resolveServerSentryDsn();

if (dsn) {
  Sentry.init({
    dsn,
    environment: resolveSentryEnvironment(),
    release: resolveSentryRelease(),
    tracesSampleRate: 0,
    beforeSend(event) {
      return scrubSentryEvent(
        event as unknown as Record<string, unknown>,
      ) as typeof event | null;
    },
  });
}
