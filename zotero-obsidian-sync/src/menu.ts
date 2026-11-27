/**
 * Main-window integration: Tools menu entry + cleanup on unload.
 */

const MENU_ITEM_ID = 'zos-tools-sync-all';

export function addToolsMenuItem(window: any, onSyncAll: () => void): void {
  const doc = window.document;
  const popup = doc.getElementById('menu_ToolsPopup');
  if (!popup || doc.getElementById(MENU_ITEM_ID)) return;

  const item = doc.createXULElement('menuitem');
  item.id = MENU_ITEM_ID;
  item.setAttribute('label', '同步所选分类到 Obsidian（含历史文献）');
  item.addEventListener('command', () => {
    onSyncAll();
  });
  popup.appendChild(item);
}

export function removeToolsMenuItem(window: any): void {
  window.document.getElementById(MENU_ITEM_ID)?.remove();
}
