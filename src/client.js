const vscode = require("vscode");

/**
 * API client for the Airlock console.
 * Handles auth, session creation, audit streaming, and kill switch.
 */
class AirlockClient {
  constructor(context) {
    this.context = context;
    this.connected = false;
    this.token = null;
    this.sessions = [];
    this.auditEvents = [];
    this.reloadConfig();
  }

  reloadConfig() {
    const config = vscode.workspace.getConfiguration("airlock");
    this.baseUrl = (config.get("consoleUrl") || "http://localhost:3000").replace(/\/$/, "");
    this.apiToken = config.get("apiToken") || "";
    this.defaultIsolation = config.get("defaultIsolation") || "gvisor";
  }

  async connect() {
    this.reloadConfig();
    return this.testConnection();
  }

  async testConnection() {
    try {
      const res = await fetch(`${this.baseUrl}/api/sessions`, {
        headers: this.authHeaders(),
      });
      this.connected = res.ok;
      return res.ok;
    } catch {
      this.connected = false;
      return false;
    }
  }

  authHeaders() {
    const headers = { "Content-Type": "application/json" };
    if (this.apiToken) {
      headers["Authorization"] = `Bearer ${this.apiToken}`;
    }
    return headers;
  }

  async getSessions() {
    const res = await fetch(`${this.baseUrl}/api/sessions`, {
      headers: this.authHeaders(),
    });
    if (!res.ok) throw new Error(`Failed to fetch sessions: ${res.status}`);
    this.sessions = await res.json();
    return this.sessions;
  }

  async createSession({ prompt, isolation, project, branch }) {
    const sessionId = `sn-${Date.now().toString(36)}`;
    const res = await fetch(`${this.baseUrl}/api/sessions`, {
      method: "POST",
      headers: this.authHeaders(),
      body: JSON.stringify({
        sessionId,
        agent: "claude-code-sonnet-5",
        project,
        branch,
        isolation,
      }),
    });
    if (!res.ok) throw new Error(`Failed to create session: ${res.status}`);
    return res.json();
  }

  async getAuditEvents() {
    const res = await fetch(`${this.baseUrl}/api/audit`, {
      headers: this.authHeaders(),
    });
    if (!res.ok) throw new Error(`Failed to fetch audit events: ${res.status}`);
    this.auditEvents = await res.json();
    return this.auditEvents;
  }

  async killSwitch() {
    const activeSessions = this.sessions.filter(
      (s) => s.status === "running" || s.status === "reviewing"
    );
    const sessionIds = activeSessions.map((s) => s.sessionId || s.id);
    if (sessionIds.length === 0) {
      return { terminated: 0, incidentId: "NONE" };
    }
    const res = await fetch(`${this.baseUrl}/api/kill-switch`, {
      method: "POST",
      headers: this.authHeaders(),
      body: JSON.stringify({ sessionIds, reason: "VS Code kill switch" }),
    });
    if (!res.ok) throw new Error(`Kill switch failed: ${res.status}`);
    return res.json();
  }

  async getComments(sessionId = "sn-7f3a9c1e") {
    const res = await fetch(
      `${this.baseUrl}/api/comments?sessionId=${sessionId}`,
      { headers: this.authHeaders() }
    );
    if (!res.ok) throw new Error(`Failed to fetch comments: ${res.status}`);
    return res.json();
  }

  async postComment(text, sessionId = "sn-7f3a9c1e") {
    const res = await fetch(`${this.baseUrl}/api/comments`, {
      method: "POST",
      headers: this.authHeaders(),
      body: JSON.stringify({ text, sessionId, author: "You" }),
    });
    if (!res.ok) throw new Error(`Failed to post comment: ${res.status}`);
    return res.json();
  }
}

module.exports = { AirlockClient };
