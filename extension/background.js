/* Query Copilot — service worker (MV3) */
const PANEL_PATH = "src/sidepanel.html";

function enableActionOpensPanel() {
  if (!chrome.sidePanel || !chrome.sidePanel.setPanelBehavior) return;
  chrome.sidePanel
    .setPanelBehavior({ openPanelOnActionClick: true })
    .catch(() => {
      /* Older Chrome builds: the action popup fallback is not used. */
    });
}

chrome.runtime.onInstalled.addListener(() => {
  enableActionOpensPanel();
});

chrome.runtime.onStartup.addListener(() => {
  enableActionOpensPanel();
});

enableActionOpensPanel();

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (!message || typeof message !== "object") return false;

  if (message.type === "QC_OPEN_TAB") {
    chrome.tabs.create({ url: chrome.runtime.getURL(PANEL_PATH) }).then(
      (tab) => sendResponse({ ok: true, tabId: tab.id }),
      (error) => sendResponse({ ok: false, error: String(error) })
    );
    return true;
  }

  if (message.type === "QC_OPEN_PANEL") {
    const windowId = message.windowId;
    const options = windowId ? { windowId } : {};
    chrome.sidePanel
      .open(options)
      .then(() => sendResponse({ ok: true }))
      .catch((error) => sendResponse({ ok: false, error: String(error) }));
    return true;
  }

  return false;
});
