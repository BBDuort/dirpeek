import { MAX_SUPERSEDED_SESSIONS, SUPERSEDED_SESSION_TTL_MS } from "./constants.js";

interface SupersededSession {
  readonly sessionId: string;
  readonly expiresAt: number;
}

export class SupersededSessions {
  private readonly entries = new Map<string, SupersededSession>();

  remember(workspaceKey: string, sessionId: string): void {
    this.entries.delete(workspaceKey);
    if (this.entries.size >= MAX_SUPERSEDED_SESSIONS) {
      const oldest = this.entries.keys().next();
      if (!oldest.done) {
        this.entries.delete(oldest.value);
      }
    }
    this.entries.set(workspaceKey, {
      sessionId,
      expiresAt: Date.now() + SUPERSEDED_SESSION_TTL_MS,
    });
  }

  has(workspaceKey: string, sessionId: string): boolean {
    const entry = this.entries.get(workspaceKey);
    if (!entry) {
      return false;
    }
    if (entry.expiresAt <= Date.now()) {
      this.entries.delete(workspaceKey);
      return false;
    }
    return entry.sessionId === sessionId;
  }
}
