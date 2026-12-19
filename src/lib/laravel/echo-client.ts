"use client";

import Echo from "laravel-echo";
import Pusher from "pusher-js";

import {
  getLaravelReverbPublicConfig,
  type LaravelReverbPublicConfig,
} from "@/lib/env";

type ReverbEchoInstance = Echo<"reverb">;

let cachedEcho: ReverbEchoInstance | null = null;
let cachedConfigKey: string | null = null;

/**
 * Returns a shared browser-side Laravel Echo instance configured for Laravel Reverb,
 * authenticating private channels strictly through the same-origin Next.js BFF
 * `POST /api/realtime/auth` (which forwards the HttpOnly `dalilak_session` cookie
 * to Laravel `POST /api/v1/broadcasting/auth` — zero tokens in browser storage!).
 */
export function getLaravelEchoClient(
  configOverride?: LaravelReverbPublicConfig | null,
): ReverbEchoInstance | null {
  if (typeof window === "undefined") {
    return null;
  }

  const cfg = configOverride ?? getLaravelReverbPublicConfig();
  if (!cfg) {
    return null;
  }

  const nextKey = `${cfg.scheme}://${cfg.host}:${cfg.port}/${cfg.appKey}`;
  if (cachedEcho && cachedConfigKey === nextKey) {
    return cachedEcho;
  }
  if (cachedEcho) {
    disconnectLaravelEchoClient();
  }
  cachedConfigKey = nextKey;

  (window as unknown as { Pusher?: typeof Pusher }).Pusher = Pusher;

  cachedEcho = new Echo({
    broadcaster: "reverb",
    key: cfg.appKey,
    wsHost: cfg.host,
    wsPort: cfg.port,
    wssPort: cfg.port,
    forceTLS: cfg.forceTLS,
    enabledTransports: cfg.forceTLS ? ["wss", "ws"] : ["ws", "wss"],
    disableStats: true,
    authorizer: (channel: { name: string }) => ({
      authorize: (
        socketId: string,
        callback: (error: Error | null, data: { auth: string } | null) => void,
      ) => {
        void fetch("/api/realtime/auth", {
          method: "POST",
          credentials: "same-origin",
          headers: {
            "Content-Type": "application/json",
            Accept: "application/json",
          },
          body: JSON.stringify({
            socket_id: socketId,
            channel_name: channel.name,
          }),
        })
          .then(async (response) => {
            if (!response.ok) {
              throw new Error(`Channel authorization failed (${response.status})`);
            }
            const json = (await response.json()) as {
              auth?: unknown;
              data?: { auth?: unknown };
            };
            const authToken =
              typeof json.auth === "string"
                ? json.auth
                : typeof json.data?.auth === "string"
                  ? json.data.auth
                  : null;
            if (!authToken) {
              throw new Error("Invalid channel authorization payload");
            }
            callback(null, { auth: authToken });
          })
          .catch((error: unknown) => {
            callback(
              error instanceof Error
                ? error
                : new Error("Realtime authorization error"),
              null,
            );
          });
      },
    }),
  });

  return cachedEcho;
}

/**
 * Resets the cached Echo client (e.g. on logout or clean session teardown).
 */
export function disconnectLaravelEchoClient(): void {
  if (cachedEcho) {
    try {
      cachedEcho.disconnect();
    } catch {
      // ignore disconnect errors
    }
    cachedEcho = null;
    cachedConfigKey = null;
  }
}
