/** A panel drawn by a small script in media/. It gets data, never code. */
import { randomBytes } from "node:crypto";
import * as vscode from "vscode";

export class View {
  constructor(context, name, onMessage) {
    this.media = vscode.Uri.joinPath(context.extensionUri, "media");
    this.name = name;
    this.onMessage = onMessage;
    this.last = null;
  }

  resolveWebviewView(view) {
    this.view = view;
    const { webview } = view;
    webview.options = { enableScripts: true, localResourceRoots: [this.media] };
    webview.onDidReceiveMessage((m) => {
      if (m.type === "ready") {
        if (this.last) webview.postMessage(this.last);
      } else this.onMessage(m);
    });
    // Moved to another place, the new one is there before the old one goes.
    view.onDidDispose(() => {
      if (this.view === view) this.view = null;
    });
    const url = (f) => webview.asWebviewUri(vscode.Uri.joinPath(this.media, f));
    const nonce = randomBytes(16).toString("hex");
    // Statements come from Codeforces: pictures may load and
    // carry their size, scripts may not run.
    webview.html = `<!doctype html>
<html lang="en"><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src https:; style-src ${webview.cspSource} 'unsafe-inline'; script-src 'nonce-${nonce}'">
<link rel="stylesheet" href="${url("view.css")}"></head>
<body><main id="app"></main><script nonce="${nonce}" src="${url(`${this.name}.js`)}"></script></body></html>`;
  }

  /** Kept, so a panel opened later still has something to show. */
  post(data) {
    this.last = data;
    this.send(data);
  }

  /** For now only, e.g. what a search found. */
  send(data) {
    this.view?.webview.postMessage(data);
  }
}
