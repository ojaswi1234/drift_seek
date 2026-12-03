import { DefaultSession, DefaultUser } from "next-auth";
import { DefaultJWT } from "next-auth/jwt";

declare module "next-auth" {
  /**
   * Returned by `useSession`, `getSession` and received as a prop on the `SessionProvider` React Context
   */
  interface Session {
    user: {
      /** The user's GitHub username. */
      username?: string | null;
      /** The user's GitHub ID. */
      id?: string | null;
      /** Whether current GitHub OAuth grant includes workflow scope for 1-click setup & personal CI dispatch. */
      hasWorkflowScope?: boolean;
    } & DefaultSession["user"];
  }

  interface User extends DefaultUser {
    username?: string | null;
  }
}

declare module "next-auth/jwt" {
  /** Returned by the `jwt` callback and sent to the `session` callback. */
  interface JWT extends DefaultJWT {
    /** The user's GitHub username. */
    username?: string | null;
    /** The user's GitHub ID. */
    id?: string | null;
    /** Server-only GitHub OAuth access token (never forwarded to client session). */
    accessToken?: string;
    /** Server-only granted OAuth scopes string. */
    scope?: string;
    /** Server-only GitHub OAuth refresh token (when GitHub App OAuth expiring tokens are enabled). */
    refreshToken?: string;
    /** Server-only OAuth access token expiration timestamp (ms). */
    accessTokenExpiresAt?: number;
  }
}
