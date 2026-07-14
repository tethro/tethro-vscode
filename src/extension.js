const vscode = require("vscode");
const { AirlockPanel } = require("./panel");
const { AirlockTreeProvider } = require("./treeProvider");
const { AirlockClient } = require("./client");

let client;
let panel;

/**
 * @param {vscode.ExtensionContext} context
 */
function activate(context) {
  console.log("[airlock] extension activated");

  // Initialize the API client
  client = new AirlockClient(context);

  // Register tree views
  const sessionsProvider = new AirlockTreeProvider(client, "sessions");
  const reviewProvider = new AirlockTreeProvider(client, "review");
  const alertsProvider = new AirlockTreeProvider(client, "alerts");

  context.subscriptions.push(
    vscode.window.registerTreeDataProvider("airlock.sessions", sessionsProvider),
    vscode.window.registerTreeDataProvider("airlock.review", reviewProvider),
    vscode.window.registerTreeDataProvider("airlock.alerts", alertsProvider)
  );

  // Register commands
  context.subscriptions.push(
    vscode.commands.registerCommand("airlock.openReview", () => {
      AirlockPanel.createOrShow(context, client);
    }),
    vscode.commands.registerCommand("airlock.startSession", async () => {
      await startSession(client);
    }),
    vscode.commands.registerCommand("airlock.killSwitch", async () => {
      await triggerKillSwitch(client);
    }),
    vscode.commands.registerCommand("airlock.connect", async () => {
      await connectToConsole(context, client);
    })
  );

  // Auto-connect if configured
  const config = vscode.workspace.getConfiguration("airlock");
  if (config.get("consoleUrl")) {
    client.connect();
  }

  // Watch for config changes
  context.subscriptions.push(
    vscode.workspace.onDidChangeConfiguration((e) => {
      if (e.affectsConfiguration("airlock")) {
        client.reloadConfig();
      }
    })
  );

  // Status bar item
  const statusItem = vscode.window.createStatusBarItem(
    vscode.StatusBarAlignment.Left,
    50
  );
  statusItem.text = "$(shield) Airlock";
  statusItem.tooltip = "Airlock: sandboxed";
  statusItem.command = "airlock.openReview";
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
    .getConfiguration("airlock")
    .get("defaultIsolation", "gvisor");

  const project = vscode.workspace.name || "untitled";
  const branch = "feat/airlock-session";

  try {
    const session = await client.createSession({ prompt, isolation, project, branch });
    vscode.window.showInformationMessage(
      `[airlock] Session ${session.sessionId} started (${isolation})`
    );
    AirlockPanel.createOrShow(vscode.extensions.getExtension("airlock.airlock").exports, client);
  } catch (err) {
    vscode.window.showErrorMessage(`[airlock] Failed to start session: ${err.message}`);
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
      `[airlock] Kill switch executed — ${result.terminated} sessions terminated (incident ${result.incidentId})`
    );
  } catch (err) {
    vscode.window.showErrorMessage(`[airlock] Kill switch failed: ${err.message}`);
  }
}

async function connectToConsole(context, client) {
  const url = await vscode.window.showInputBox({
    prompt: "Airlock console URL",
    value: vscode.workspace.getConfiguration("airlock").get("consoleUrl"),
  });
  if (!url) return;

  await vscode.workspace.getConfiguration("airlock").update("consoleUrl", url, true);
  client.reloadConfig();
  const ok = await client.testConnection();
  if (ok) {
    vscode.window.showInformationMessage(`[airlock] Connected to ${url}`);
  } else {
    vscode.window.showWarningMessage(
      `[airlock] Could not reach ${url}. Is the console running?`
    );
  }
}

function deactivate() {
  console.log("[airlock] extension deactivated");
}

module.exports = { activate, deactivate };
