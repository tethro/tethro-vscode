const vscode = require("vscode");
const path = require("path");

/**
 * Webview panel that shows the Tethro diff review UI inside VS Code.
 */
class TethroPanel {
  static currentPanel;

  static createOrShow(context, client) {
    const column = vscode.window.activeTextEditor
      ? vscode.window.activeTextEditor.viewColumn
      : undefined;

    if (TethroPanel.currentPanel) {
      TethroPanel.currentPanel.panel.reveal(column);
      return;
    }

    const panel = vscode.window.createWebviewPanel(
      "tethroReview",
      "Tethro — Diff Review",
      column || vscode.ViewColumn.One,
      {
        enableScripts: true,
        retainContextWhenHidden: true,
        localResourceRoots: [
          vscode.Uri.joinPath(context.extensionUri, "media"),
        ],
      }
    );

    TethroPanel.currentPanel = new TethroPanel(panel, context, client);
  }

  constructor(panel, context, client) {
    this.panel = panel;
    this.context = context;
    this.client = client;
    this.disposables = [];

    this.update();

    this.panel.onDidDispose(() => this.dispose(), null, this.disposables);

    this.panel.webview.onDidReceiveMessage(
      (message) => this.handleMessage(message),
      null,
      this.disposables
    );
  }

  async update() {
    try {
      const sessions = await this.client.getSessions().catch(() => []);
      const activeSession =
        sessions.find((s) => s.sessionId === this.client.activeSessionId) ||
        sessions.find((s) => s.status === "reviewing" || s.status === "running") ||
        sessions[0];
      if (activeSession?.sessionId) {
        this.client.activeSessionId = activeSession.sessionId;
      }
      const sid = activeSession?.sessionId;
      const [comments, auditEvents, diff] = await Promise.all([
        this.client.getComments(sid).catch(() => []),
        this.client.getAuditEvents().catch(() => []),
        this.client.getDiff(sid).catch(() => ({ files: [] })),
      ]);

      this.panel.webview.html = this.getHtml(activeSession, comments, auditEvents, diff);
    } catch (err) {
      this.panel.webview.html = this.getErrorHtml(err.message);
    }
  }

  async handleMessage(message) {
    switch (message.command) {
      case "postComment":
        try {
          vscode.window.withProgress(
            {
              location: vscode.ProgressLocation.Notification,
              title: "[tethro] Feeding comment to agent…",
              cancellable: false,
            },
            async () => {
              const result = await this.client.postComment(message.text);
              vscode.window.showInformationMessage(
                `[tethro] Agent replied (${(result.agentText || "").slice(0, 80)}…)`
              );
              await this.update();
            }
          );
        } catch (err) {
          vscode.window.showErrorMessage(`[tethro] ${err.message}`);
        }
        break;
      case "approve":
        try {
          await this.client.updateSessionStatus(undefined, "completed");
          vscode.window.showInformationMessage("[tethro] Session marked completed");
          this.update();
        } catch (err) {
          vscode.window.showErrorMessage(`[tethro] ${err.message}`);
        }
        break;
      case "reject":
        try {
          await this.client.updateSessionStatus(undefined, "failed");
          vscode.window.showWarningMessage("[tethro] Session rejected / marked failed");
          this.update();
        } catch (err) {
          vscode.window.showErrorMessage(`[tethro] ${err.message}`);
        }
        break;
      case "refresh":
        this.update();
        break;
    }
  }

  getHtml(session, comments, auditEvents, diff) {
    const nonce = getNonce();
    const files = diff?.files || [];
    const activeFile = files[0];
    const fileList =
      files.length === 0
        ? `<div class="file-item">No working-tree changes</div>`
        : files
            .map(
              (f, i) =>
                `<div class="file-item${i === 0 ? " active" : ""}">${escapeHtml(
                  f.path || f.file || "file"
                )} <span class="badge">+${f.plus ?? 0} -${f.minus ?? 0}</span></div>`
            )
            .join("");

    const hunks = activeFile?.hunks || [];
    let diffHtml = "";
    if (hunks.length) {
      diffHtml = hunks
        .flatMap((h) => [
          `<div class="diff-line">${escapeHtml(h.header || "")}</div>`,
          ...(h.lines || []).map((line) => {
            const cls =
              line.type === "add" ? "diff-add" : line.type === "del" ? "diff-del" : "";
            const prefix =
              line.type === "add" ? "+" : line.type === "del" ? "-" : " ";
            return `<div class="diff-line ${cls}">${escapeHtml(prefix + (line.text || ""))}</div>`;
          }),
        ])
        .join("");
    } else if (typeof activeFile?.diff === "string") {
      diffHtml = activeFile.diff
        .split("\n")
        .map((line) => {
          const cls = line.startsWith("+")
            ? "diff-add"
            : line.startsWith("-")
              ? "diff-del"
              : "";
          return `<div class="diff-line ${cls}">${escapeHtml(line)}</div>`;
        })
        .join("");
    } else if (activeFile) {
      diffHtml = `<div class="diff-line">+${activeFile.plus ?? 0} / -${activeFile.minus ?? 0} (open file in editor for full hunk)</div>`;
    } else {
      diffHtml = `<div class="diff-line">No diff available</div>`;
    }

    return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; script-src 'nonce-${nonce}';" />
  <title>Tethro — Diff Review</title>
  <style>
    body {
      font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif;
      background: var(--vscode-editor-background);
      color: var(--vscode-editor-foreground);
      margin: 0;
      padding: 0;
      display: grid;
      grid-template-columns: 240px 1fr 300px;
      height: 100vh;
      overflow: hidden;
    }
    .col { overflow-y: auto; border-right: 1px solid var(--vscode-panel-border); }
    .col:last-child { border-right: none; border-left: 1px solid var(--vscode-panel-border); }
    .header {
      padding: 10px 12px;
      font-size: 11px;
      font-weight: 600;
      text-transform: uppercase;
      letter-spacing: 0.5px;
      color: var(--vscode-descriptionForeground);
      border-bottom: 1px solid var(--vscode-panel-border);
      position: sticky; top: 0;
      background: var(--vscode-editor-background);
    }
    .file-item {
      padding: 4px 12px 4px 24px;
      font-size: 12px;
      font-family: var(--vscode-editor-font-family);
      cursor: pointer;
      color: var(--vscode-foreground);
    }
    .file-item:hover { background: var(--vscode-list-hoverBackground); }
    .file-item.active { background: var(--vscode-list-activeSelectionBackground); }
    .diff-line { padding: 0 8px; font-family: var(--vscode-editor-font-family); font-size: 12px; white-space: pre; }
    .diff-add { background: var(--vscode-diffEditor-insertedTextBackground); color: var(--vscode-diffEditor-insertedTextForeground); }
    .diff-del { background: var(--vscode-diffEditor-removedTextBackground); color: var(--vscode-diffEditor-removedTextForeground); }
    .comment {
      padding: 8px 12px;
      border-bottom: 1px solid var(--vscode-panel-border);
    }
    .comment-author { font-size: 11px; font-weight: 600; color: var(--vscode-textLink-foreground); }
    .comment-text { font-size: 12px; margin-top: 4px; color: var(--vscode-foreground); }
    .comment-time { font-size: 10px; color: var(--vscode-descriptionForeground); }
    .badge {
      display: inline-block;
      font-size: 9px;
      padding: 1px 5px;
      border-radius: 3px;
      background: var(--vscode-badge-background);
      color: var(--vscode-badge-foreground);
    }
    .input-row {
      display: flex; gap: 6px; padding: 8px 12px;
      border-top: 1px solid var(--vscode-panel-border);
      position: sticky; bottom: 0;
      background: var(--vscode-editor-background);
    }
    input {
      flex: 1;
      background: var(--vscode-input-background);
      border: 1px solid var(--vscode-input-border);
      color: var(--vscode-input-foreground);
      padding: 4px 8px;
      font-size: 12px;
      font-family: inherit;
    }
    button {
      background: var(--vscode-button-background);
      color: var(--vscode-button-foreground);
      border: none;
      padding: 4px 10px;
      font-size: 12px;
      cursor: pointer;
    }
    button:hover { background: var(--vscode-button-hoverBackground); }
    .session-info {
      padding: 8px 12px;
      font-size: 11px;
      font-family: var(--vscode-editor-font-family);
      border-bottom: 1px solid var(--vscode-panel-border);
    }
  </style>
</head>
<body>
  <div class="col">
    <div class="header">Files Changed</div>
    <div class="session-info">
      ${session ? `${escapeHtml(session.sessionId)}<br/>${escapeHtml(session.agent)}<br/>${escapeHtml(session.branch || "")}` : "No active session"}
    </div>
    ${fileList}
  </div>

  <div class="col">
    <div class="header">${escapeHtml(activeFile?.path || activeFile?.file || "Diff")}</div>
    ${diffHtml}
  </div>

  <div class="col">
    <div class="header">Live Thread</div>
    ${(comments || [])
      .map(
        (c) => `
      <div class="comment">
        <div>
          <span class="comment-author">${escapeHtml(c.author)}</span>
          ${c.fedToAgent ? '<span class="badge">fed to agent</span>' : ""}
          <span class="comment-time">${new Date(c.createdAt).toLocaleTimeString()}</span>
        </div>
        <div class="comment-text">${escapeHtml(c.text)}</div>
      </div>
    `
      )
      .join("")}
    <div class="input-row">
      <input id="commentInput" placeholder="Comment — fed to agent" onkeydown="if(event.key==='Enter'){post()}" />
      <button onclick="post()">Send</button>
    </div>
    <div class="input-row">
      <button onclick="approve()" style="background:var(--vscode-testing-iconPassed)">Approve</button>
      <button onclick="reject()" style="background:var(--vscode-testing-iconFailed)">Reject</button>
    </div>
  </div>

  <script nonce="${nonce}">
    const vscode = acquireVsCodeApi();
    function post() {
      const input = document.getElementById('commentInput');
      if (input.value.trim()) {
        vscode.postMessage({ command: 'postComment', text: input.value });
        input.value = '';
      }
    }
    function approve() { vscode.postMessage({ command: 'approve' }); }
    function reject() { vscode.postMessage({ command: 'reject' }); }
  </script>
</body>
</html>`;
  }

  getErrorHtml(message) {
    return `<!DOCTYPE html>
<html><head><meta charset="UTF-8"><style>
  body { font-family: -apple-system, sans-serif; padding: 40px; color: var(--vscode-errorForeground); }
  h1 { font-size: 16px; }
  p { font-size: 13px; color: var(--vscode-descriptionForeground); }
  code { background: var(--vscode-textCodeBlock-background); padding: 2px 6px; font-size: 12px; }
</style></head><body>
  <h1>Could not connect to Tethro console</h1>
  <p>${message}</p>
  <p>Make sure the console is running at <code>${this.client.baseUrl}</code></p>
  <p>Run <code>tethro.connect</code> to configure the console URL.</p>
</body></html>`;
  }

  dispose() {
    TethroPanel.currentPanel = undefined;
    this.panel.dispose();
    while (this.disposables.length) {
      const d = this.disposables.pop();
      if (d) d.dispose();
    }
  }
}

function getNonce() {
  let text = "";
  const possible = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789";
  for (let i = 0; i < 32; i++) {
    text += possible.charAt(Math.floor(Math.random() * possible.length));
  }
  return text;
}

function escapeHtml(s) {
  return String(s ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

module.exports = { TethroPanel };
