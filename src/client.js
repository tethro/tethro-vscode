const vscode = require("vscode");

/**
 * API client for the Tethro console.
 * Handles auth, session spawn, audit streaming, kill switch, and live agent feed.
 */
class TethroClient {
  constructor(context) {
    this.context = context;
    this.connected = false;
    this.token = null;
    this.sessions = [];
    this.auditEvents = [];
    this.activeSessionId = null;
    this.reloadConfig();
  }

  reloadConfig() {
    const config = vscode.workspace.getConfiguration("tethro");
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

  workspacePath() {
    const folders = vscode.workspace.workspaceFolders;
    return folders?.[0]?.uri.fsPath || process.cwd();
  }

  async getSessions() {
    const res = await fetch(`${this.baseUrl}/api/sessions`, {
      headers: this.authHeaders(),
    });
    if (!res.ok) throw new Error(`Failed to fetch sessions: ${res.status}`);
    this.sessions = await res.json();
    if (!this.activeSessionId && this.sessions.length) {
      const active =
        this.sessions.find((s) => s.status === "running" || s.status === "reviewing") ||
        this.sessions[0];
      this.activeSessionId = active?.sessionId || null;
    }
    return this.sessions;
  }

  async createSession({ prompt, isolation, project, branch }) {
    const res = await fetch(`${this.baseUrl}/api/sessions/spawn`, {
      method: "POST",
      headers: this.authHeaders(),
      body: JSON.stringify({
        agent: "claude-code-sonnet-5",
        project,
        branch,
        isolation: isolation === "none" ? "none" : isolation,
        prompt,
        workspacePath: this.workspacePath(),
      }),
    });
    if (!res.ok) {
      const err = await res.text();
      throw new Error(`Failed to spawn session: ${res.status} ${err}`);
    }
    const session = await res.json();
    this.activeSessionId = session.sessionId;
    return session;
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

  resolveSessionId(sessionId) {
    return sessionId || this.activeSessionId || null;
  }

  async getComments(sessionId) {
    const sid = this.resolveSessionId(sessionId);
    if (!sid) return [];
    const res = await fetch(
      `${this.baseUrl}/api/comments?sessionId=${encodeURIComponent(sid)}`,
      { headers: this.authHeaders() }
    );
    if (!res.ok) throw new Error(`Failed to fetch comments: ${res.status}`);
    return res.json();
  }

  async getDiff(sessionId) {
    const sid = this.resolveSessionId(sessionId);
    if (!sid) return { files: [] };
    const res = await fetch(
      `${this.baseUrl}/api/diff?sessionId=${encodeURIComponent(sid)}&ref=WORKING`,
      { headers: this.authHeaders() }
    );
    if (!res.ok) throw new Error(`Failed to fetch diff: ${res.status}`);
    return res.json();
  }

  async updateSessionStatus(sessionId, status) {
    const sid = this.resolveSessionId(sessionId);
    if (!sid) throw new Error("No active session");
    const res = await fetch(`${this.baseUrl}/api/sessions/${encodeURIComponent(sid)}`, {
      method: "PATCH",
      headers: this.authHeaders(),
      body: JSON.stringify({ status }),
    });
    if (!res.ok) throw new Error(`Failed to update session: ${res.status}`);
    return res.json();
  }

  /**
   * Same bridge as Live thread ↔ tethro run:
   * 1) POST /api/comments
   * 2) stream POST /api/agent-reply
   * 3) persist agent reply as a comment
   */
  async postComment(text, sessionId) {
    const sid = this.resolveSessionId(sessionId);
    if (!sid) throw new Error("No active session — start one with Tethro: Start Session");

    const res = await fetch(`${this.baseUrl}/api/comments`, {
      method: "POST",
      headers: this.authHeaders(),
      body: JSON.stringify({
        text,
        sessionId: sid,
        author: "You",
        fedToAgent: true,
      }),
    });
    if (!res.ok) throw new Error(`Failed to post comment: ${res.status}`);
    const comment = await res.json();

    let agentText = "";
    try {
      const replyRes = await fetch(`${this.baseUrl}/api/agent-reply`, {
        method: "POST",
        headers: this.authHeaders(),
        body: JSON.stringify({
          comment: text,
          sessionId: sid,
          agent: "workspace-agent",
        }),
      });
      if (!replyRes.ok) {
        throw new Error(`agent-reply ${replyRes.status}`);
      }
      const reader = replyRes.body?.getReader();
      if (reader) {
        const decoder = new TextDecoder();
        let buffer = "";
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });
          const lines = buffer.split("\n");
          buffer = lines.pop() || "";
          for (const line of lines) {
            if (!line.startsWith("data: ")) continue;
            const payload = line.slice(6).trim();
            if (!payload || payload === "[DONE]") continue;
            try {
              const parsed = JSON.parse(payload);
              if (typeof parsed === "string") agentText = parsed;
              else if (parsed?.text) agentText = parsed.text;
              else if (parsed?.type === "token" && parsed.text) agentText = parsed.text;
            } catch {
              agentText = payload.replace(/^"|"$/g, "");
            }
          }
        }
      }
    } catch (err) {
      agentText = `(agent-reply failed: ${err.message})`;
    }

    if (agentText) {
      await fetch(`${this.baseUrl}/api/comments`, {
        method: "POST",
        headers: this.authHeaders(),
        body: JSON.stringify({
          text: agentText,
          sessionId: sid,
          author: "Agent",
          isAgent: true,
          fedToAgent: false,
        }),
      });
    }

    return { comment, agentText, sessionId: sid };
  }
}

module.exports = { TethroClient };
