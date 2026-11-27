/**
 * Zotero Obsidian Sync — bootstrap.
 * Targets Zotero 7–11 (bootstrap pattern unchanged; verified against the
 * 7/9/10 branches and main (=11.0) source).
 */

async function install() {}

async function startup({ id, version, rootURI }, reason) {
  await Zotero.PreferencePanes.register({
    pluginID: 'obsidian-sync@zotero-obsidian',
    src: rootURI + 'preferences.xhtml',
    label: 'Obsidian 同步',
  });

  // Runs in this bootstrap scope: Zotero / Services / Components /
  // IOUtils / PathUtils are all available as globals.
  Services.scriptloader.loadSubScript(rootURI + 'content/scripts/main.js');
  await Zotero.ObsidianSync.init({ id, version, rootURI });
}

async function onMainWindowLoad({ window }, reason) {
  await Zotero.ObsidianSync?.onMainWindowLoad(window);
}

async function onMainWindowUnload({ window }, reason) {
  await Zotero.ObsidianSync?.onMainWindowUnload(window);
}

async function shutdown({ id, version, resourceURI, rootURI }, reason) {
  if (reason === (typeof APP_SHUTDOWN !== 'undefined' ? APP_SHUTDOWN : 3)) {
    return;
  }
  await Zotero.ObsidianSync?.destroy(reason);
  Zotero.ObsidianSync = undefined;
}

async function uninstall() {}
