const vscode = require("vscode");

/**
 * Tree data provider for the Airlock sidebar views.
 * Shows sessions, review queue, and alerts.
 */
class AirlockTreeProvider {
  constructor(client, viewType) {
    this.client = client;
    this.viewType = viewType;
    this._onDidChange = new vscode.EventEmitter();
    this.onDidChangeTreeData = this._onDidChange.event;
    this.items = [];

    // Poll for updates every 5 seconds
    this.interval = setInterval(() => this.refresh(), 5000);
    this.refresh();
  }

  refresh() {
    if (this.viewType === "sessions") {
      this.client.getSessions().then((sessions) => {
        this.items = sessions || [];
        this._onDidChange.fire();
      }).catch(() => {});
    } else if (this.viewType === "review") {
      this.client.getSessions().then((sessions) => {
        this.items = (sessions || []).filter(
          (s) => s.status === "reviewing" || s.status === "blocked"
        );
        this._onDidChange.fire();
      }).catch(() => {});
    } else if (this.viewType === "alerts") {
      this.client.getAuditEvents().then((events) => {
        this.items = (events || [])
          .filter((e) => e.severity === "critical" || e.severity === "warn")
          .slice(0, 20);
        this._onDidChange.fire();
      }).catch(() => {});
    }
  }

  getTreeItem(element) {
    return element;
  }

  getChildren(element) {
    if (element) return [];

    if (this.viewType === "sessions") {
      return this.items.map((s) => {
        const item = new vscode.TreeItem(
          `${s.sessionId || s.id} — ${s.status}`,
          vscode.TreeItemCollapsibleState.None
        );
        item.description = `${s.agent} · ${s.project}`;
        item.tooltip = `${s.agent} on ${s.project} (${s.branch})\nIsolation: ${s.isolation}\nDuration: ${s.duration}`;
        item.iconPath = this.statusIcon(s.status);
        item.contextValue = "session";
        return item;
      });
    }

    if (this.viewType === "review") {
      return this.items.map((s) => {
        const item = new vscode.TreeItem(
          s.sessionId || s.id,
          vscode.TreeItemCollapsibleState.None
        );
        item.description = `${s.filesTouched} files`;
        item.tooltip = `${s.agent} on ${s.project}\n${s.filesTouched} files touched`;
        item.iconPath = new vscode.ThemeIcon("comment-discussion");
        item.command = {
          command: "airlock.openReview",
          title: "Open Review",
          arguments: [],
        };
        return item;
      });
    }

    if (this.viewType === "alerts") {
      return this.items.map((e) => {
        const item = new vscode.TreeItem(
          `${e.category}: ${e.target}`,
          vscode.TreeItemCollapsibleState.None
        );
        item.description = e.outcome;
        item.tooltip = `${e.agent} · ${e.category} · ${e.outcome}\n${e.target}`;
        item.iconPath = this.severityIcon(e.severity);
        return item;
      });
    }

    return [];
  }

  statusIcon(status) {
    const map = {
      running: "play",
      reviewing: "comment",
      blocked: "blocked",
      completed: "check",
      failed: "error",
    };
    return new vscode.ThemeIcon(map[status] || "circle");
  }

  severityIcon(severity) {
    const map = {
      critical: "error",
      warn: "warning",
      info: "info",
    };
    return new vscode.ThemeIcon(map[severity] || "info");
  }

  dispose() {
    clearInterval(this.interval);
  }
}

module.exports = { AirlockTreeProvider };
