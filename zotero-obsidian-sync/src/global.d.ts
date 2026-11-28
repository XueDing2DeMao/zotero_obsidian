/**
 * Minimal ambient typings for the Zotero plugin runtime.
 * Surface verified against zotero/zotero branches 7.0 / 9.0 / 10.0 / main(11):
 * bootstrap scope, prefs.js auto-load, PreferencePanes, Notifier,
 * Search, ProgressWindow, HTTP, IOUtils/PathUtils.
 * Only the surface actually used by this plugin is declared.
 */

declare const Components: any;
declare const Services: any;
declare const ChromeUtils: any;

declare const IOUtils: {
  stat(path: string): Promise<{ size: number }>;
  read(path: string, options?: { maxBytes?: number }): Promise<Uint8Array>;
  write(path: string, data: Uint8Array, options?: { mode?: 'create' | 'overwrite'; tmpPath?: string }): Promise<void>;
  exists(path: string): Promise<boolean>;
  getChildren(path: string): Promise<string[]>;
  readUTF8(path: string): Promise<string>;
  writeUTF8(
    path: string,
    contents: string,
    options?: {
      mode?: 'overwrite' | 'create';
      noOverwrite?: boolean;
      flush?: boolean;
      tmpPath?: string;
    },
  ): Promise<void>;
  makeDirectory(
    path: string,
    options?: { createAncestors?: boolean; ignoreExisting?: boolean },
  ): Promise<void>;
  move(
    source: string,
    destination: string,
    options?: { noOverwrite?: boolean },
  ): Promise<void>;
  remove(
    path: string,
    options?: { recursive?: boolean; ignoreAbsent?: boolean },
  ): Promise<void>;
};

declare const PathUtils: {
  join(...parts: string[]): string;
  filename(path: string): string;
  parent(path: string): string;
  normalize(path: string): string;
  isAbsolute(path: string): boolean;
};

interface ZoteroCreator {
  firstName?: string;
  lastName?: string;
  fieldMode?: number;
  creatorTypeID?: number;
}

interface ZoteroTag {
  tag: string;
  type?: number;
}

interface ZoteroItem {
  id: number;
  key: string;
  version: number;
  libraryID: number;
  itemTypeID: number;
  deleted?: boolean;
  getField(field: string, unformatted?: boolean, includeBaseMapped?: boolean): string;
  getCreators(): ZoteroCreator[];
  getTags(): ZoteroTag[];
  getAttachments(): number[];
  getCollections(includeTrashed?: boolean): number[];
  isRegularItem(): boolean;
  isAnnotation(): boolean;
  isAttachment(): boolean;
  isPDFAttachment?(): boolean;
  isNote(): boolean;
  // annotation fields
  annotationType?: string;
  annotationText?: string;
  annotationComment?: string;
  annotationColor?: string;
  annotationPageLabel?: string;
  annotationPosition?: string;
  getAnnotations?(): ZoteroItem[];
  annotationSortIndex?: string;
  parentItemID?: number;
  topLevelItem?: ZoteroItem;
}

interface ZoteroCollection {
  id: number;
  key: string;
  name: string;
  libraryID: number;
  parentID: number | false | undefined;
  version: number;
}

interface NotifierObserver {
  notify(
    event: string,
    type: string,
    ids: number[] | string[],
    extraData?: Record<string, any>,
  ): void;
}

interface ZoteroGlobal {
  version: string;
  isMac: boolean;
  isWin: boolean;
  isLinux: boolean;
  debug(message: string): void;
  logError(error: unknown): void;
  getMainWindow(): any;
  getMainWindows(): any[];
  launchURL(url: string): void;
  Prefs: {
    get(name: string, global?: boolean): any;
    set(name: string, value: any, global?: boolean): void;
  };
  PreferencePanes: {
    register(options: {
      pluginID: string;
      src: string;
      label?: string;
      scripts?: string[];
      stylesheets?: string[];
    }): Promise<any>;
  };
  DB?: { waitForTransaction(): Promise<void> };
  Notifier: {
    registerObserver(
      observer: NotifierObserver,
      types: string[],
      id?: string,
      priority?: number,
    ): string;
    unregisterObserver(id: string): void;
  };
  Items: {
    getAsync(ids: number[]): Promise<ZoteroItem[]>;
    getByLibraryAndKeyAsync(libraryID: number, key: string): Promise<ZoteroItem | false>;
  };
  Collections: {
    get(id: number): ZoteroCollection | undefined;
    getByLibrary(libraryID: number, recursive?: boolean, includeTrashed?: boolean): ZoteroCollection[];
  };
  Annotations?: { getCacheImagePath(annotation: ZoteroItem): string };
  Libraries: {
    userLibraryID: number;
    get(libraryID: number): { id: number; name: string; type: string };
  };
  CreatorTypes: { getName(creatorTypeID: number): string };
  ItemTypes: { getName(itemTypeID: number): string };
  Search: new () => {
    libraryID: number;
    addCondition(condition: string, operator: string, value?: string): void;
    search(): Promise<number[]>;
  };
  DataDirectory: { dir: string };
  ProgressWindow: new (options?: any) => {
    show(): void;
    close(): void;
    changeHeadline(text: string, cssIconKey?: string, postText?: string): void;
    addDescription(text: string): void;
    addLines(labels: any[], icons?: any[]): void;
    startCloseTimer(ms: number, requireMouseOver?: boolean): void;
  };
}

declare const Zotero: ZoteroGlobal & { ObsidianSync?: any };

declare module '*.css' { const css: string; export default css; }

declare module '*.png' {
  const url: string;
  export default url;
}
