import type * as Electron from "electron";

const appWindows = new Set<Electron.BrowserWindow>();

export function registerAppRendererWindow(window: Electron.BrowserWindow): () => void {
  appWindows.add(window);
  return () => void appWindows.delete(window);
}

export function isAppRendererSender(event: {
  readonly sender: { readonly id: number };
  readonly senderFrame?: unknown;
}): boolean {
  for (const window of appWindows) {
    if (
      !window.isDestroyed() &&
      window.webContents.id === event.sender.id &&
      window.webContents.mainFrame === event.senderFrame
    )
      return true;
  }
  return false;
}
