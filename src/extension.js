const vscode = require("vscode");
const { TethroPanel } = require("./panel");
const { TethroTreeProvider } = require("./treeProvider");
const { TethroClient } = require("./client");

let client;
let panel;

/**
 * @param {vscode.ExtensionContext} context
 */
function activate(context) {
  console.log("[tethro] extension activated");

  // Initialize the API client
  client = new TethroClient(context);

  // Register tree views
  const sessionsProvider = new TethroTreeProvider(client, "sessions");
  const reviewProvider = new TethroTreeProvider(client, "review");
  const alertsProvider = new TethroTreeProvider(client, "alerts");

  context.subscriptions.push(
    vscode.window.registerTreeDataProvider("tethro.sessions", sessionsProvider),
    vscode.window.registerTreeDataProvider("tethro.review", reviewProvider),
    vscode.window.registerTreeDataProvider("tethro.alerts", alertsProvider)
  );

  // Register commands
  context.subscriptions.push(
    vscode.commands.registerCommand("tethro.openReview", () => {
      TethroPanel.createOrShow(context, client);
    }),
    vscode.commands.registerCommand("tethro.startSession", async () => {
      await startSession(client);
    }),
    vscode.commands.registerCommand("tethro.killSwitch", async () => {
      await triggerKillSwitch(client);
    }),
    vscode.commands.registerCommand("tethro.connect", async () => {
      await connectToConsole(context, client);
    })
  );

  // Auto-connect if configured
  const config = vscode.workspace.getConfiguration("tethro");
  if (config.get("consoleUrl")) {
    client.connect();
  }

  // Watch for config changes
  context.subscriptions.push(
    vscode.workspace.onDidChangeConfiguration((e) => {
      if (e.affectsConfiguration("tethro")) {
        client.reloadConfig();
      }
    })
  );

  // Status bar item
  const statusItem = vscode.window.createStatusBarItem(
    vscode.StatusBarAlignment.Left,
    50
  );
  statusItem.text = "$(shield) Tethro";
  statusItem.tooltip = "Tethro: sandboxed";
  statusItem.command = "tethro.openReview";
  statusItem.show();
  context.subscriptions.push(statusItem);
}

async function startSession(client) {
  const prompt = await vscode.window.showInputBox({
    prompt: "What should the agent do?",
    placeHolder: "e.g., Add idempotency to the refund webhook",
  });
  if (!prompt) return;

  const isolation = vscode.workspace
    .getConfiguration("tethro")
    .get("defaultIsolation", "gvisor");

  const project = vscode.workspace.name || "untitled";
  const branch = "feat/tethro-session";

  try {
    const session = await client.createSession({ prompt, isolation, project, branch });
    vscode.window.showInformationMessage(
      `[tethro] Session ${session.sessionId} started (${isolation})`
    );
    TethroPanel.createOrShow(vscode.extensions.getExtension("tethro.tethro").exports, client);
  } catch (err) {
    vscode.window.showErrorMessage(`[tethro] Failed to start session: ${err.message}`);
  }
}

async function triggerKillSwitch(client) {
  const confirm = await vscode.window.showWarningMessage(
    "Emergency Kill Switch — terminate ALL active agent sessions?",
    { modal: true },
    "Kill all sessions"
  );
  if (confirm !== "Kill all sessions") return;

  try {
    const result = await client.killSwitch();
    vscode.window.showErrorMessage(
      `[tethro] Kill switch executed — ${result.terminated} sessions terminated (incident ${result.incidentId})`
    );
  } catch (err) {
    vscode.window.showErrorMessage(`[tethro] Kill switch failed: ${err.message}`);
  }
}

async function connectToConsole(context, client) {
  const url = await vscode.window.showInputBox({
    prompt: "Tethro console URL",
    value: vscode.workspace.getConfiguration("tethro").get("consoleUrl"),
  });
  if (!url) return;

  await vscode.workspace.getConfiguration("tethro").update("consoleUrl", url, true);
  client.reloadConfig();
  const ok = await client.testConnection();
  if (ok) {
    vscode.window.showInformationMessage(`[tethro] Connected to ${url}`);
  } else {
    vscode.window.showWarningMessage(
      `[tethro] Could not reach ${url}. Is the console running?`
    );
  }
}

function deactivate() {
  console.log("[tethro] extension deactivated");
}

module.exports = { activate, deactivate };
