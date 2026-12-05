import type { SessionUser } from '../../shared/schemas';
import type { SessionRepository, UserRepository } from '../db/users.repository';
import { hashPassword, verifyAgainstDummy, verifyPassword } from './password';
import { generateToken, hashToken } from './session';

export interface AuthServiceDeps {
  users: UserRepository;
  sessions: SessionRepository;
  sessionTtlHours: number;
  now: () => Date;
}

export interface CreatedSession {
  token: string;
  csrfToken: string;
  expiresAt: Date;
  user: SessionUser;
}

export interface AuthenticatedSession {
  user: SessionUser;
  csrfToken: string;
}

export class AuthService {
  constructor(private readonly deps: AuthServiceDeps) {}

  async login(email: string, password: string): Promise<CreatedSession | null> {
    const normalizedEmail = email.trim().toLowerCase();
    const user = await this.deps.users.findByEmail(normalizedEmail);

    const valid = user ? await verifyPassword(password, user.password_hash) : await verifyAgainstDummy(password);
    if (!user || !valid) return null;

    const token = generateToken();
    const csrfToken = generateToken();
    const now = this.deps.now();
    const expiresAt = new Date(now.getTime() + this.deps.sessionTtlHours * 60 * 60 * 1000);

    const tokenHash = await hashToken(token);
    await this.deps.sessions.create({
      tokenHash,
      userId: user.id,
      csrfToken,
      createdAt: now.toISOString(),
      expiresAt: expiresAt.toISOString(),
    });

    return {
      token,
      csrfToken,
      expiresAt,
      user: { id: user.id, email: user.email, displayName: user.display_name, role: user.role },
    };
  }

  async authenticate(token: string | undefined): Promise<AuthenticatedSession | null> {
    if (!token) return null;
    const tokenHash = await hashToken(token);
    return await this.deps.sessions.findActive(tokenHash, this.deps.now().toISOString());
  }

  async logout(token: string | undefined): Promise<void> {
    if (!token) return;
    const tokenHash = await hashToken(token);
    await this.deps.sessions.delete(tokenHash);
  }

  /** Idempotently creates the bootstrap operator from configuration. */
  async ensureOperator(seed: {
    email: string;
    password: string;
    displayName: string;
  }): Promise<'created' | 'existing'> {
    if (await this.deps.users.findByEmail(seed.email)) return 'existing';

    const passwordHash = await hashPassword(seed.password);
    await this.deps.users.create({
      id: crypto.randomUUID(),
      email: seed.email,
      displayName: seed.displayName,
      passwordHash,
      role: 'coordinator',
      createdAt: this.deps.now().toISOString(),
    });
    return 'created';
  }

  async purgeExpiredSessions(): Promise<void> {
    await this.deps.sessions.deleteExpired(this.deps.now().toISOString());
  }
}
