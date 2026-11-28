import { getConfigFolder, saveConfigFolder } from './template/obsidianConfig';
import { getVisionSettings, getVisionProviderProfile, saveVisionSettings, validateVisionSettings } from './vision/settings';
import { VISION_PROVIDERS, providerPreset } from './vision/providers';
import { testVisionConnection, connectionErrorMessage } from './vision/testConnection';
import { inspectStyles, repairStyles } from './template/tagStyles';
import { getDeletionPolicy, setDeletionPolicy, DeletionPolicy } from './engine/deletions';
import { getSelectedCollectionKeys, saveSelectedCollectionKeys } from './syncScope';
import { buildCollectionTree } from './engine/collectionMirror';
import { DEFAULT_CATEGORIES, ANNOTATION_COLORS, getAnnotationCategories, saveAnnotationCategories } from './annotationCategories';
/**
 * Preference pane wiring. The XHTML fragment calls
 * Zotero.ObsidianSync.prefs.onPaneLoad(window) on load; population,
 * listeners and persistence all happen here (runs in plugin scope).
 */

import { getPrefs, setPref, PluginPrefs, autoSyncEnabled, autoFigureScanEnabled, syncOnPdfCloseEnabled, getAutoSyncMinutes, validAutoSyncMinutes, MAX_AUTO_SYNC_MINUTES } from './prefsManager';
import { discoverVaults, testVaultWritable, VaultInfo } from './vault/vaultStore';
import { SyncReport, SyncProgress } from './engine/syncEngine';

export interface PrefsPaneDelegate {
  onScheduleChanged(): void;
  onAutoFigureScanDisabled(): void;
  onSyncNow(prefs: PluginPrefs, onProgress?: (progress: SyncProgress) => void): Promise<SyncReport>;
}

export class PrefsPane {
  private boundPanes = new WeakSet<object>();

  constructor(private delegate: PrefsPaneDelegate) {}

  onPaneLoad(window: any): void {
    const doc = window.document;
    const $ = (id: string) => doc.getElementById(id);
    const pane = $('zotero-obsidian-sync-prefs');
    if (!pane || this.boundPanes.has(pane)) return;
    this.boundPanes.add(pane);

    // Disclosure only changes presentation; form values and selections stay mounted.
    for (const name of ['sync', 'location', 'scope']) {
      const section = $(`zos-${name}-section`);
      const key = `extensions.obsidianSync.ui.${name}Expanded`;
      section.open = Zotero.Prefs.get(key, true) ?? (name !== 'sync');
      section.addEventListener('toggle', () => Zotero.Prefs.set(key, section.open, true));
    }

    const vaultSelect: any = $('zos-vault-select');
    const vaultPopup: any = $('zos-vault-popup');
    const vaultPathInput: any = $('zos-vault-path');
    let discoveredVaults: VaultInfo[] = [];
    const updateVaultSummary = () => {
      const path = String(vaultPathInput.value ?? '').trim();
      const vault = discoveredVaults.find(v => v.path === path);
      $('zos-vault-summary').textContent = vault
        ? `${vault.name}${vault.open ? '（使用中）' : ''}`
        : path.split(/[\\/]/).filter(Boolean).pop() || '未选择笔记库';
      $('zos-vault-summary').setAttribute('title', path);
    };
    vaultPathInput.addEventListener('input', updateVaultSummary);
    const configInput: any = $('zos-config-folder');
    const styleStatus: any = $('zos-style-status');
    const rootFolderInput: any = $('zos-root-folder');
    const unfiledInput: any = $('zos-unfiled-folder');
    const statusEl: any = $('zos-status');
    const visionSettings = getVisionSettings();
    const providerSelect = $('zos-vision-provider');
    const providerPopup = $('zos-vision-provider-popup');
    for (const preset of VISION_PROVIDERS) {
      const option = doc.createXULElement('menuitem');
      option.setAttribute('value', preset.id);
      option.setAttribute('label', preset.label);
      providerPopup.appendChild(option);
    }
    let selectedProvider = visionSettings.provider!;
    providerSelect.value = selectedProvider;
    $('zos-vision-enabled').checked = visionSettings.enabled;
    $('zos-vision-endpoint').value = visionSettings.endpoint;
    $('zos-vision-model').value = visionSettings.model;
    $('zos-vision-key').value = visionSettings.apiKey;
    const readVisionSettings = () => ({
      provider: selectedProvider,
      enabled: !!$('zos-vision-enabled').checked,
      endpoint: String($('zos-vision-endpoint').value ?? '').trim(),
      model: String($('zos-vision-model').value ?? '').trim(),
      apiKey: String($('zos-vision-key').value ?? '').trim(),
    });
    const visionTestButton = $('zos-vision-test');
    const visionStatus = $('zos-vision-status');
    let testingVision = false;
    let visionRevision = 0;
    const providerDrafts = new Map<string, ReturnType<typeof readVisionSettings>>();
    providerSelect.addEventListener('command', () => {
      const next = providerPreset(String(providerSelect.value)).id;
      if (next === selectedProvider) return;
      providerDrafts.set(selectedProvider, readVisionSettings());
      const profile = providerDrafts.get(next) ?? getVisionProviderProfile(next);
      selectedProvider = next;
      providerSelect.value = next;
      $('zos-vision-endpoint').value = profile.endpoint;
      $('zos-vision-model').value = profile.model;
      $('zos-vision-key').value = profile.apiKey;
      visionRevision++;
      visionStatus.textContent = '配置已修改，请重新测试';
    });
    for (const id of ['zos-vision-endpoint', 'zos-vision-model', 'zos-vision-key']) {
      $(id).addEventListener('input', () => {
        visionRevision++;
        visionStatus.textContent = '配置已修改，请重新测试';
      });
    }
    visionTestButton.addEventListener('click', async () => {
      if (testingVision) return;
      const settings = readVisionSettings();
      const revision = visionRevision;
      testingVision = true;
      visionTestButton.disabled = true;
      visionStatus.textContent = '正在验证 API 配置与图像输入…';
      try {
        await testVisionConnection(settings);
        visionStatus.textContent = '测试成功：API 鉴权与图像请求正常。点击“保存设置”应用当前配置。';
      } catch (error) {
        visionStatus.textContent = `测试失败：${connectionErrorMessage(error)}`;
      } finally {
        if (revision !== visionRevision || JSON.stringify(settings) !== JSON.stringify(readVisionSettings())) {
          visionStatus.textContent = '测试期间配置已修改，请重新测试';
        }
        testingVision = false;
        visionTestButton.disabled = false;
      }
    });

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
      updateVaultSummary();
      return prefs;
    };

    const refreshVaults = async () => {
      const refreshButton = $('zos-vault-refresh');
      refreshButton.disabled = true;
      setStatus('正在查找笔记库…');
      let vaults: VaultInfo[] = [];
      try {
        vaults = await discoverVaults();
      } catch (e) {
        Zotero.logError(e);
        setStatus(`查找 Vault 失败：${String(e)}`);
        return;
      } finally {
        refreshButton.disabled = false;
      }
      // Use the same native XUL menu as Zotero's own preferences. HTML
      // select popups do not work reliably in the chrome preference window.
      vaultPopup.replaceChildren();
      const addItem = (label: string, value: string) => {
        const item = doc.createXULElement('menuitem');
        item.setAttribute('label', label);
        item.setAttribute('value', value);
        vaultPopup.appendChild(item);
      };
      addItem('— 选择笔记库 —', '');
      const current = String(vaultPathInput.value ?? '').trim();
      for (const v of vaults) {
        addItem(v.open ? `${v.name}（使用中）` : v.name, v.path);
      }
      vaultSelect.value = vaults.some(v => v.path === current) ? current : '';
      discoveredVaults = vaults;
      updateVaultSummary();
      setStatus(
        vaults.length > 0
          ? ''
          : '未发现笔记库，可手动输入路径。',
      );
    };

    const styleAction = async (action: 'check' | 'repair' | 'choose') => {
      const buttons = ['zos-config-choose', 'zos-style-check', 'zos-style-repair'].map($);
      buttons.forEach(button => { button.disabled = true; });
      try {
        const vault = String(vaultPathInput.value ?? '').trim();
        let folder = String(configInput.value ?? '').trim();
        if (action === 'choose') {
          if (!vault) throw new Error('请先选择 Vault。');
          const { FilePicker } = ChromeUtils.importESModule('chrome://zotero/content/modules/filePicker.mjs');
          const picker = new FilePicker();
          picker.init(window, '选择 Vault 内的 Obsidian 配置目录', picker.modeGetFolder);
          picker.displayDirectory = vault;
          if (await picker.show() !== picker.returnOK) return;
          folder = picker.file;
        }
        // Checking is read-only; save/choose/repair explicitly persist the folder.
        if (action !== 'check') {
          folder = saveConfigFolder(vault, folder);
          configInput.value = folder;
          persist();
        }
        styleStatus.textContent = action === 'repair' ? '正在备份并修复样式…' : '正在检查样式…';
        const result = action === 'repair' ? await repairStyles(vault, folder) : await inspectStyles(vault, folder);
        const issues = result.styles.filter(style => style.state !== 'ok' || !style.enabled);
        styleStatus.textContent = action === 'repair' ? '样式已修复，原文件已备份'
          : !issues.length ? '样式文件正常 · 已启用'
          : issues.some(style => style.state === 'missing') ? '样式文件缺失 · 可修复'
          : issues.some(style => style.state === 'modified') ? '样式已自定义或为旧版'
          : '样式未启用 · 可修复';
      } catch (e: any) {
        styleStatus.textContent = `操作失败：${e?.message ?? e}`;
      } finally { buttons.forEach(button => { button.disabled = false; }); }
    };
    $('zos-config-choose').addEventListener('click', () => styleAction('choose'));
    $('zos-style-check').addEventListener('click', () => styleAction('check'));
    $('zos-style-repair').addEventListener('click', () => styleAction('repair'));

    const loadValues = () => {
      const prefs = getPrefs();
      vaultPathInput.value = prefs.vaultPath;
      configInput.value = getConfigFolder(prefs.vaultPath);
      rootFolderInput.value = prefs.rootFolder;
      unfiledInput.value = prefs.unfiledFolder;
      updateVaultSummary();
    };

    vaultSelect.addEventListener('command', () => {
      if (vaultSelect.value) {
        vaultPathInput.value = vaultSelect.value;
        const prefs = persist();
        configInput.value = getConfigFolder(prefs.vaultPath);
        styleStatus.textContent = '样式 · 尚未检查';
        setStatus('笔记库已切换');
      }
    });
    vaultPathInput.addEventListener('change', () => {
      const prefs = persist();
      configInput.value = getConfigFolder(prefs.vaultPath);
      styleStatus.textContent = '样式 · 尚未检查';
    });
    rootFolderInput.addEventListener('change', persist);
    unfiledInput.addEventListener('change', persist);
    $('zos-vault-refresh').addEventListener('click', () => {
      refreshVaults().catch((e) => Zotero.logError(e));
    });
    $('zos-test').addEventListener('click', async () => {
      const prefs = persist();
      const err = await testVaultWritable(prefs.vaultPath);
      setStatus(err ?? '写入测试通过');
    });
    const collapsedCollections = new Set<string>();
    const knownBranches = new Set<string>();
    let scopeCheckboxes: Array<{ key: string; input: any }> = [];
    const selectedKeys = () => scopeCheckboxes.filter(row => row.input.checked).map(row => row.key);
    const updateCount = () => { $('zos-scope-count').textContent = `已选 ${selectedKeys().length} 个分类`; };
    const renderScope = (selection: string[]) => {
      const container = $('zos-collections');
      container.replaceChildren();
      scopeCheckboxes = [];
      const tree = buildCollectionTree(Zotero.Libraries.userLibraryID, '');
      // Zotero returns its own locale-sorted recursive order; preserve it.
      const nodes = [...tree.byID.values()];
      const rows: Array<{ key: string; label: string; path: string; depth: number; ancestors: string[]; hasChildren: boolean }> = [];
      const visited = new Set<number>();
      const visit = (node: typeof nodes[number], depth: number, ancestors: string[] = []) => {
        if (visited.has(node.id)) return;
        visited.add(node.id);
        rows.push({ key: node.key, label: node.name, path: node.path, depth, ancestors, hasChildren: nodes.some(child => child.parentID === node.id) });
        for (const child of nodes) if (child.parentID === node.id) visit(child, depth + 1, [...ancestors, node.key]);
      };
      for (const node of nodes) if (!node.parentID || !tree.byID.has(node.parentID)) visit(node, 0);
      for (const node of nodes) if (!visited.has(node.id)) visit(node, 0);
      for (const key of selection) {
        if (!tree.byKey.has(key)) rows.push({ key, label: `已删除的分类 [${key}]（请取消勾选）`, path: key, depth: 0, ancestors: [], hasChildren: false });
      }
      // New branches start collapsed; refresh preserves the user's disclosure choices.
      for (const row of rows) {
        if (row.hasChildren && !knownBranches.has(row.key)) {
          knownBranches.add(row.key);
          collapsedCollections.add(row.key);
        }
      }
      const rendered: Array<{ row: typeof rows[number]; element: any; toggle: any }> = [];
      const updateVisibility = () => {
        for (const { row, element, toggle } of rendered) {
          element.style.display = row.ancestors.some(key => collapsedCollections.has(key)) ? 'none' : 'flex';
          if (row.hasChildren) {
            const expanded = !collapsedCollections.has(row.key);
            toggle.textContent = expanded ? '▾' : '▸';
            toggle.setAttribute('aria-expanded', String(expanded));
            toggle.setAttribute('aria-label', `${expanded ? '折叠' : '展开'} ${row.label}`);
          }
        }
      };
      for (const row of rows) {
        const element = doc.createElementNS('http://www.w3.org/1999/xhtml', 'div');
        element.style.alignItems = 'center';
        element.style.paddingLeft = `${row.depth * 20}px`;
        element.setAttribute('title', row.path);
        const toggle = doc.createElementNS('http://www.w3.org/1999/xhtml', row.hasChildren ? 'button' : 'span');
        toggle.setAttribute('class', 'zos-tree-toggle');
        if (row.hasChildren) {
          toggle.type = 'button';
          toggle.addEventListener('click', () => {
            if (collapsedCollections.has(row.key)) collapsedCollections.delete(row.key);
            else collapsedCollections.add(row.key);
            updateVisibility();
          });
        } else toggle.setAttribute('aria-hidden', 'true');
        element.appendChild(toggle);
        // The disclosure button is outside the label: expanding never toggles selection.
        const label = doc.createElementNS('http://www.w3.org/1999/xhtml', 'label');
        label.style.cssText = 'display: inline-flex; align-items: center;';
        const input = doc.createElementNS('http://www.w3.org/1999/xhtml', 'input');
        input.type = 'checkbox';
        input.checked = selection.includes(row.key);
        input.addEventListener('change', updateCount);
        label.appendChild(input);
        const text = doc.createElementNS('http://www.w3.org/1999/xhtml', 'span');
        text.textContent = ` ${row.label}`;
        label.appendChild(text);
        element.appendChild(label);
        container.appendChild(element);
        scopeCheckboxes.push({ key: row.key, input });
        rendered.push({ row, element, toggle });
      }
      updateVisibility();
      updateCount();
      if (!rows.length) container.textContent = '我的文库中暂无分类，请先在 Zotero 中创建分类。';
    };
    const saveScope = () => {
      const keys = selectedKeys();
      saveSelectedCollectionKeys(keys);
      persist();
      return keys;
    };
    renderScope(getSelectedCollectionKeys());
    $('zos-refresh-collections').addEventListener('click', () => renderScope(selectedKeys()));
    let syncing = false;
    const sync = async () => {
      if (syncing) return;
      const button = $('zos-sync-now');
      const progressBar = $('zos-progress');
      if (!selectedKeys().length) {
        setStatus('请先选择至少一个 Zotero 分类。');
        return;
      }
      try { saveSettings(); } catch (e: any) { setStatus(`保存失败：${e?.message ?? e}`); return; }
      syncing = true;
      button.setAttribute('disabled', 'true');
      progressBar.hidden = false;
      progressBar.removeAttribute('value');
      setStatus('正在查找所选分类的历史文献…');
      try {
        const report = await this.delegate.onSyncNow(persist(), progress => {
          if (progress.phase === 'preparing') {
            progressBar.removeAttribute('value');
            setStatus('正在查找所选分类的历史文献…');
          } else {
            const percent = progress.total ? Math.round(progress.processed / progress.total * 100) : 100;
            progressBar.value = percent;
            setStatus(`${progress.phase === 'done' ? '同步完成' : '同步中'}：${progress.processed}/${progress.total}（${percent}%）${progress.title ? ` · ${progress.title}` : ''}`);
          }
        });
        setStatus(
          `完成：共 ${report.total} 条，新建 ${report.created}，更新 ${report.updated}，无变化 ${report.unchanged}` +
          (report.errors.length ? `，失败 ${report.errors.length}：${report.errors.slice(0, 3).join('；')}` : '。'),
        );
      } catch (e: any) {
        progressBar.value = 0;
        setStatus(`❌ ${e?.message ?? e}`);
      } finally {
        syncing = false;
        button.removeAttribute('disabled');
        progressBar.hidden = true;
      }
    };
    $('zos-sync-now').addEventListener('click', sync);

    const autoFigures = $('zos-auto-figure-scan');
    autoFigures.checked = autoFigureScanEnabled();
    const closeSync = $('zos-sync-on-pdf-close');
    closeSync.checked = syncOnPdfCloseEnabled();
    const autoSync = $('zos-auto-sync');
    autoSync.checked = autoSyncEnabled();
    const interval = $('zos-auto-sync-minutes');
    interval.value = String(getAutoSyncMinutes());
    interval.max = String(MAX_AUTO_SYNC_MINUTES);
    interval.disabled = !autoSync.checked;
    const summary = $('zos-sync-summary');
    const updateSyncSummary = () => {
      const modes: string[] = [];
      if (autoSync.checked) modes.push(`每 ${getAutoSyncMinutes()} 分钟`);
      if (closeSync.checked) modes.push('关闭 PDF 时同步');
      if (!modes.length) modes.push('仅手动同步');
      if (autoFigures.checked) modes.push('自动识图');
      const text = modes.join(' · ');
      summary.textContent = text;
      summary.setAttribute('title', text);
    };
    updateSyncSummary();
    autoFigures.addEventListener('change', () => {
      Zotero.Prefs.set('extensions.obsidianSync.autoFigureScan', autoFigures.checked, true);
      if (!autoFigures.checked) this.delegate.onAutoFigureScanDisabled();
      updateSyncSummary();
      setStatus(autoFigures.checked ? '下次打开 PDF 时将自动识别插图。' : '自动识别已关闭，可在文献插图侧栏手动识别。');
    });
    closeSync.addEventListener('change', () => {
      Zotero.Prefs.set('extensions.obsidianSync.syncOnPdfClose', closeSync.checked, true);
      updateSyncSummary();
      setStatus(closeSync.checked ? '关闭 PDF 时将同步当前文献。' : '关闭 PDF 时的同步已关闭。');
    });
    interval.addEventListener('change', () => {
      const minutes = Number(interval.value);
      if (!validAutoSyncMinutes(minutes)) {
        interval.value = String(getAutoSyncMinutes());
        setStatus(`同步间隔须为 1 至 ${MAX_AUTO_SYNC_MINUTES} 的整数，已保留原设置。`);
        return;
      }
      if (minutes !== getAutoSyncMinutes()) {
        Zotero.Prefs.set('extensions.obsidianSync.autoSyncMinutes', minutes, true);
        this.delegate.onScheduleChanged();
      }
      setStatus(`自动同步间隔已设为 ${minutes} 分钟。`);
      updateSyncSummary();
    });
    autoSync.addEventListener('change', () => {
      Zotero.Prefs.set('extensions.obsidianSync.autoSync', autoSync.checked, true);
      interval.disabled = !autoSync.checked;
      updateSyncSummary();
      this.delegate.onScheduleChanged();
      setStatus(autoSync.checked ? '定时同步已开启' : '定时同步已暂停。');
    });
    const deletionPolicy = $('zos-deletion-policy');
    deletionPolicy.value = getDeletionPolicy();
    // Re-read when opening: a deletion dialog can change the policy meanwhile.
    deletionPolicy.addEventListener('popupshowing', () => { deletionPolicy.value = getDeletionPolicy(); });
    deletionPolicy.addEventListener('command', () => {
      setDeletionPolicy(deletionPolicy.value as DeletionPolicy);
      setStatus('删除设置已保存');
    });
    const categories = getAnnotationCategories();
    for (const [color] of ANNOTATION_COLORS) {
      $(`zos-color-${color.slice(1)}`).value = categories[color] ?? '';
    }
    $('zos-reset-colors').addEventListener('click', () => {
      for (const [color] of ANNOTATION_COLORS) {
        $(`zos-color-${color.slice(1)}`).value = DEFAULT_CATEGORIES[color];
      }
      setStatus('已恢复默认，点击“保存设置”生效。');
    });
    const saveSettings = () => {
      const vision = readVisionSettings();
      validateVisionSettings(vision);
      // Validate/persist the config folder before changing the shared sync settings.
      const vault = String(vaultPathInput.value ?? '').trim();
      configInput.value = saveConfigFolder(vault, String(configInput.value ?? '').trim());
      saveVisionSettings(vision);
      saveScope();
      const previous = getAnnotationCategories();
      const next = { ...previous };
      for (const [color] of ANNOTATION_COLORS) {
        next[color] = String($(`zos-color-${color.slice(1)}`).value ?? '').trim();
      }
      saveAnnotationCategories(next);
    };
    $('zos-save-settings').addEventListener('click', () => {
      try {
        saveSettings();
        setStatus(selectedKeys().length ? '设置已保存' : '设置已保存 · 未选择同步分类');
      } catch (e: any) { setStatus(`保存失败：${e?.message ?? e}`); }
    });
    loadValues();
    refreshVaults().catch((e) => Zotero.logError(e));
  }
}
