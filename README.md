# Tethro — VS Code Extension

Sandbox AI coding agents, review diffs with live-thread feedback, and enforce security policies — without leaving VS Code.

## Installation

### From source
```bash
cd mini-services/vscode-extension
npm install
npx @vscode/vsce package
code --install-extension tethro-0.9.4.vsix
```

### From marketplace (when published)
```bash
code --install-extension tethro.tethro
```

## Setup

1. **Start the Tethro console** (local or cloud):
   ```bash
   cd /path/to/tethro
   bun run dev
   ```

2. **Connect the extension**:
   - Run `Tethro: Connect to Console` from the command palette (`Ctrl+Shift+P`)
   - Enter the console URL (default: `http://localhost:3000`)
   - Set your API token in Settings > Tethro > API Token

3. **Start a session**:
   - Run `Tethro: Start Sandboxed Agent Session`
   - Enter your prompt
   - The agent runs in a microVM, output appears in the review panel

## Features

- **Sidebar views**: Sessions, Review Queue, Alerts
- **Diff review panel**: Syntax-highlighted diffs with file tree
- **Live-thread comments**: Inline comments injected into the agent's context
- **Kill switch**: Emergency termination of all sessions (`Ctrl+Shift+A K`)
- **Status bar**: Shows sandbox state at a glance

## Commands

| Command | Shortcut | Description |
|---------|----------|-------------|
| `tethro.openReview` | `Ctrl+Shift+A R` | Open the diff review panel |
| `tethro.startSession` | — | Start a new sandboxed agent session |
| `tethro.killSwitch` | `Ctrl+Shift+A K` | Emergency kill switch |
| `tethro.connect` | — | Connect to an Tethro console |

## Configuration

| Setting | Default | Description |
|---------|---------|-------------|
| `tethro.consoleUrl` | `http://localhost:3000` | URL of the Tethro console |
| `tethro.apiToken` | `""` | API token for authentication |
| `tethro.defaultIsolation` | `gvisor` | Default isolation level (none/docker/gvisor/firecracker) |
| `tethro.autoOpenReview` | `true` | Auto-open review when agent produces output |

## Architecture

```
vscode-extension/
├── src/
│   ├── extension.js     # Entry point, command registration
│   ├── panel.js         # Webview panel (diff review UI)
│   ├── treeProvider.js  # Sidebar tree views (sessions, review, alerts)
│   └── client.js        # HTTP client for the Tethro API
├── media/
│   └── tethro-icon.svg # Activity bar icon
├── package.json         # Extension manifest
└── .vscodeignore        # Files to exclude from .vsix
```

The extension communicates with the Tethro console via HTTP API (`/api/sessions`, `/api/comments`, `/api/audit`, `/api/kill-switch`). All requests require authentication.
