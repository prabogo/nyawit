import NextAuth, { customFetch, type NextAuthConfig } from "next-auth";

const PROVIDER_ID = "oidc";

export function buildAuthConfig(
  env: NodeJS.ProcessEnv = process.env,
): NextAuthConfig {
  const issuer = env.OIDC_ISSUER;
  if (!issuer) {
    throw new Error(
      "OIDC_ISSUER is not set. Copy .env.example to .env and run `make env`.",
    );
  }

  const clientId = env.OIDC_CLIENT_ID;
  const clientSecret = env.OIDC_CLIENT_SECRET;
  if (!clientId || !clientSecret) {
    throw new Error(
      "OIDC_CLIENT_ID and OIDC_CLIENT_SECRET are not set. Copy .env.example to .env and run `make env`.",
    );
  }

  if (!env.AUTH_SECRET) {
    throw new Error(
      "AUTH_SECRET is not set. Generate one with `openssl rand -base64 32`.",
    );
  }

  const authorizationUrl = env.OIDC_AUTHORIZATION_URL;
  const tokenUrl = env.OIDC_TOKEN_URL;
  const userinfoUrl = env.OIDC_USERINFO_URL;

  return {
    trustHost: true,
    secret: env.AUTH_SECRET,
    session: {
      strategy: "jwt",
      maxAge: 60 * 60,
      updateAge: 60 * 5,
    },
    pages: {
      signIn: "/login",
      error: "/login",
    },
    providers: [
      {
        id: PROVIDER_ID,
        name: "OIDC",
        type: "oidc",
        issuer,
        clientId,
        clientSecret,
        authorization: authorizationUrl
          ? {
              url: authorizationUrl,
              params: { scope: "openid profile email" },
            }
          : { params: { scope: "openid profile email" } },
        token: tokenUrl,
        userinfo: userinfoUrl,
        [customFetch]: createForwardingFetch(new URL(issuer).host),
      },
    ],
    callbacks: {
      async jwt({ token, account, profile }) {
        if (account) {
          token.accessToken = account.access_token;
          token.refreshToken = account.refresh_token;
          token.idToken = account.id_token;
          token.expiresAt = account.expires_at;
          token.provider = account.provider;
        }
        if (profile) {
          token.username = profile.preferred_username ?? profile.sub ?? undefined;
          token.groups = profile.groups ?? [];
          token.displayName = profile.name ?? null;
        }
        if (
          typeof token.expiresAt === "number" &&
          Date.now() >= token.expiresAt * 1000
        ) {
          token.error = "SessionExpired";
        } else {
          token.error = undefined;
        }
        return token;
      },
      async session({ session, token }) {
        session.accessToken = token.accessToken;
        session.idToken = token.idToken;
        session.provider = token.provider;
        session.username = token.username;
        session.groups = token.groups ?? [];
        session.error = token.error;
        if (session.user) {
          session.user.username = token.username;
          session.user.groups = token.groups ?? [];
        }
        return session;
      },
    },
  };
}

export const { handlers, auth, signIn, signOut } = NextAuth(() =>
  buildAuthConfig(),
);

export function buildEndSessionUrl(
  idToken?: string,
  env: NodeJS.ProcessEnv = process.env,
): string | null {
  const explicit = env.OIDC_LOGOUT_URL;
  if (!explicit) {
    return null;
  }

  const url = new URL(explicit);
  const postLogoutRedirect = env.OIDC_POST_LOGOUT_REDIRECT_URI;
  if (postLogoutRedirect) {
    url.searchParams.set("post_logout_redirect_uri", postLogoutRedirect);
  }
  if (idToken) {
    url.searchParams.set("id_token_hint", idToken);
  }

  return url.toString();
}

export function createForwardingFetch(publicHost: string): typeof globalThis.fetch {
  const forwardingFetch = (input: RequestInfo | URL, init?: RequestInit) => {
    const requestUrl =
      typeof input === "string"
        ? input
        : input instanceof URL
          ? input.toString()
          : input.url;

    const headers = new Headers(init?.headers);
    if (new URL(requestUrl).host !== publicHost) {
      headers.set("x-forwarded-host", publicHost);
    }
    return fetch(input, { ...init, headers });
  };

  return Object.assign(forwardingFetch, { preconnect: globalThis.fetch.preconnect });
}
