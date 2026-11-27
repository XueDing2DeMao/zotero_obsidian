/**
 * Preference pane wiring. The XHTML fragment calls
 * Zotero.ObsidianSync.prefs.onPaneLoad(window) on load; population,
 * listeners and persistence all happen here (runs in plugin scope).
 */

import { getPrefs, setPref, PluginPrefs } from './prefsManager';
import { discoverVaults, testVaultWritable, VaultInfo } from './vault/vaultStore';
import { SyncReport } from './engine/syncEngine';

export interface PrefsPaneDelegate {
  onSyncNow(prefs: PluginPrefs): Promise<SyncReport>;
}

const XHTML = 'http://www.w3.org/1999/xhtml';

export class PrefsPane {
  private boundWindows = new Set<any>();

  constructor(private delegate: PrefsPaneDelegate) {}

  onPaneLoad(window: any): void {
    if (this.boundWindows.has(window)) return;
    this.boundWindows.add(window);
    const doc = window.document;
    const $ = (id: string) => doc.getElementById(id);

    const vaultSelect: any = $('zos-vault-select');
    const vaultPathInput: any = $('zos-vault-path');
    const rootFolderInput: any = $('zos-root-folder');
    const unfiledInput: any = $('zos-unfiled-folder');
    const statusEl: any = $('zos-status');

    const setStatus = (text: string) => {
      statusEl.textContent = text;
    };

    const persist = (): PluginPrefs => {
      const prefs: PluginPrefs = {
        vaultPath: String(vaultPathInput.value ?? '').trim(),
        rootFolder: String(rootFolderInput.value ?? '').trim() || 'Zotero',
        unfiledFolder: String(unfiledInput.value ?? '').trim() || '未分类',
        truncateTitle: getPrefs().truncateTitle,
      };
      setPref('vaultPath', prefs.vaultPath);
      setPref('rootFolder', prefs.rootFolder);
      setPref('unfiledFolder', prefs.unfiledFolder);
      return prefs;
    };

    const refreshVaults = async () => {
      while (vaultSelect.firstChild) {
        vaultSelect.removeChild(vaultSelect.firstChild);
      }
      const opt = doc.createElementNS(XHTML, 'option');
      opt.value = '';
      opt.textContent = '— 选择 Vault —';
      vaultSelect.appendChild(opt);
      let vaults: VaultInfo[] = [];
      try {
        vaults = await discoverVaults();
      } catch (e) {
        Zotero.logError(e);
      }
      const current = String(vaultPathInput.value ?? '').trim();
      for (const v of vaults) {
        const o = doc.createElementNS(XHTML, 'option');
        o.value = v.path;
        o.textContent = v.open ? `${v.name}（使用中）` : v.name;
        if (v.path === current) o.setAttribute('selected', 'true');
        vaultSelect.appendChild(o);
      }
      setStatus(
        vaults.length > 0
          ? `发现 ${vaults.length} 个 Vault。`
          : '未发现 Vault，可手动输入路径。',
      );
    };

    const loadValues = () => {
      const prefs = getPrefs();
      vaultPathInput.value = prefs.vaultPath;
      rootFolderInput.value = prefs.rootFolder;
      unfiledInput.value = prefs.unfiledFolder;
    };

    vaultSelect.addEventListener('change', () => {
      if (vaultSelect.value) {
        vaultPathInput.value = vaultSelect.value;
        const prefs = persist();
        setStatus(`已选择：${prefs.vaultPath}`);
      }
    });
    vaultPathInput.addEventListener('change', persist);
    rootFolderInput.addEventListener('change', persist);
    unfiledInput.addEventListener('change', persist);
    $('zos-vault-refresh').addEventListener('click', () => {
      refreshVaults().catch((e) => Zotero.logError(e));
    });
    $('zos-test').addEventListener('click', async () => {
      const prefs = persist();
      const err = await testVaultWritable(prefs.vaultPath);
      setStatus(err ?? `✅ Vault 可写：${prefs.vaultPath}`);
    });
    $('zos-sync-now').addEventListener('click', async () => {
      const button = $('zos-sync-now');
      button.setAttribute('disabled', 'true');
      setStatus('同步中…');
      try {
        const prefs = persist();
        const report = await this.delegate.onSyncNow(prefs);
        setStatus(
          `完成：共 ${report.total} 条，新建 ${report.created}，更新 ${report.updated}` +
            (report.errors.length ? `，错误 ${report.errors.length}` : ''),
        );
      } catch (e: any) {
        setStatus(`❌ ${e?.message ?? e}`);
      } finally {
        button.removeAttribute('disabled');
      }
    });

    loadValues();
    refreshVaults().catch((e) => Zotero.logError(e));
  }
}
