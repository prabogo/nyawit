import type { DefaultSession } from "@auth/core/types";

declare module "@auth/core/types" {
  interface Session {
    accessToken?: string;
    idToken?: string;
    provider?: string;
    username?: string;
    groups?: string[];
    error?: string;
    user: DefaultSession["user"] & {
      username?: string;
      groups?: string[];
    };
  }

  interface Profile {
    sub?: string;
    name?: string;
    preferred_username?: string;
    groups?: string[];
  }
}

declare module "@auth/core/jwt" {
  interface JWT {
    accessToken?: string;
    refreshToken?: string;
    idToken?: string;
    expiresAt?: number;
    provider?: string;
    username?: string;
    groups?: string[];
    displayName?: string | null;
    error?: string;
  }
}

export {};
