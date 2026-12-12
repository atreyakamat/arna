import { Request } from 'express';
import Database from 'better-sqlite3';
import { AppConfig } from '../config';
import { ActorContext, HttpError, getActorContext } from './taskService';

export type AuthMethod = 'DEMO_HEADER' | 'SESSION_TOKEN';

export interface AuthResolutionResult {
  actor: ActorContext;
  authMethod: AuthMethod;
  isDemoAuth: boolean;
}

/**
 * Boundary contract for request authentication.
 * Current local demonstration uses DemoHeaderAuthStrategy; production deployments
 * must register a verified session cookie or signed JWT/token verifier and disable DEMO_AUTH_ENABLED.
 */
export interface AuthenticationStrategy {
  readonly method: AuthMethod;
  authenticate(req: Request, db: Database.Database, config: AppConfig): AuthResolutionResult | null;
}

export function isDemoAuthEnabled(config: AppConfig): boolean {
  if (typeof config.demoAuthEnabled === 'boolean') {
    return config.demoAuthEnabled;
  }
  return config.nodeEnv !== 'production';
}

/**
 * Future production session / Bearer token authentication seam.
 * Explicitly rejects unverified tokens instead of treating arbitrary headers as trusted identity.
 */
export class SessionTokenAuthStrategy implements AuthenticationStrategy {
  readonly method: AuthMethod = 'SESSION_TOKEN';

  authenticate(req: Request): AuthResolutionResult | null {
    const authHeader = req.header('authorization')?.trim();
    if (!authHeader) {
      return null;
    }
    throw new HttpError(
      501,
      'Session/token authentication is not yet configured in this local demonstration build.'
    );
  }
}

/**
 * Local demonstration role-switcher identity strategy.
 * Strictly gated to local demo mode and refuses silent default-user fallback.
 */
export class DemoHeaderAuthStrategy implements AuthenticationStrategy {
  readonly method: AuthMethod = 'DEMO_HEADER';

  authenticate(req: Request, db: Database.Database, config: AppConfig): AuthResolutionResult | null {
    const headerUser = req.header('x-demo-user-id')?.trim();
    // Browser download links (<a href="/api/...?userId=...">) use GET query fallback ONLY in local demo mode.
    const queryUser =
      req.method === 'GET' && typeof req.query.userId === 'string' ? req.query.userId.trim() : '';

    const userId = headerUser || queryUser;
    if (!userId) {
      return null;
    }

    if (!isDemoAuthEnabled(config)) {
      throw new HttpError(
        403,
        'Local demo header authentication (x-demo-user-id) is disabled when demo mode is off.'
      );
    }

    const actor = getActorContext(db, userId);
    return {
      actor,
      authMethod: 'DEMO_HEADER',
      isDemoAuth: true,
    };
  }
}

const defaultSessionStrategy = new SessionTokenAuthStrategy();
const defaultDemoStrategy = new DemoHeaderAuthStrategy();

/**
 * Resolves the authenticated actor for an incoming request.
 * Never falls back to a default user if credentials/demo identity are absent or disallowed.
 */
export function resolveAuthenticatedActor(
  req: Request,
  db: Database.Database,
  config: AppConfig,
  strategies: AuthenticationStrategy[] = [defaultSessionStrategy, defaultDemoStrategy]
): AuthResolutionResult {
  for (const strategy of strategies) {
    const resolved = strategy.authenticate(req, db, config);
    if (resolved) {
      return resolved;
    }
  }

  if (!isDemoAuthEnabled(config)) {
    throw new HttpError(
      401,
      'Authentication required. Demo identity headers are disabled and session authentication is required.'
    );
  }

  throw new HttpError(401, 'Authentication required: missing x-demo-user-id header.');
}
