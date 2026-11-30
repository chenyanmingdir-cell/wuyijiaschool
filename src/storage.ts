import type { AppData, BackupFile, ID } from './types';

const DB_NAME = 'wuyijiaschool-pwa';
const STORE_NAME = 'kv';
const LEGACY_STATE_KEY = 'app-state';
const LEGACY_LS_KEY = 'wuyijiaschool-pwa:app-state';
const STATE_KEY_PREFIX = 'app-state:workspace:';
const LS_KEY_PREFIX = 'wuyijiaschool-pwa:app-state:workspace:';

function stateKey(workspaceId: ID) {
  return `${STATE_KEY_PREFIX}${workspaceId}`;
}

function localStorageKey(workspaceId: ID) {
  return `${LS_KEY_PREFIX}${workspaceId}`;
}

function openDatabase(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, 1);

    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME);
      }
    };

    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

async function getItem<T>(key: string): Promise<T | null> {
  const db = await openDatabase();

  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readonly');
    const store = tx.objectStore(STORE_NAME);
    const request = store.get(key);

    request.onsuccess = () => resolve((request.result as T | undefined) ?? null);
    request.onerror = () => reject(request.error);
  });
}

async function setItem<T>(key: string, value: T): Promise<void> {
  const db = await openDatabase();

  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readwrite');
    const store = tx.objectStore(STORE_NAME);
    const request = store.put(value, key);

    request.onsuccess = () => resolve();
    request.onerror = () => reject(request.error);
  });
}

async function readCachedState<T extends AppData>(key: string, lsKey: string): Promise<T | null> {
  try {
    const stored = await getItem<T>(key);
    if (stored) return stored;
  } catch {
    // Fallback below.
  }

  try {
    const raw = localStorage.getItem(lsKey);
    return raw ? (JSON.parse(raw) as T) : null;
  } catch {
    return null;
  }
}

export async function loadAppState<T extends AppData>(workspaceId: ID): Promise<T | null> {
  return readCachedState<T>(stateKey(workspaceId), localStorageKey(workspaceId));
}

// Only used once when upgrading from versions that stored one unscoped backup.
export async function loadLegacyAppState<T extends AppData>(): Promise<T | null> {
  return readCachedState<T>(LEGACY_STATE_KEY, LEGACY_LS_KEY);
}

export async function saveAppState<T extends AppData>(workspaceId: ID, state: T): Promise<void> {
  try {
    await setItem(stateKey(workspaceId), state);
  } catch {
    // Ignore IndexedDB failures and use localStorage fallback.
  }

  try {
    localStorage.setItem(localStorageKey(workspaceId), JSON.stringify(state));
  } catch {
    // Last resort: nothing else to do.
  }
}

export function createBackupPayload(data: AppData): BackupFile {
  return {
    app: 'wuyijiaschool-pwa',
    exportedAt: new Date().toISOString(),
    data
  };
}

export function parseBackupPayload(input: string): BackupFile {
  const parsed = JSON.parse(input) as BackupFile;

  if (parsed.app !== 'wuyijiaschool-pwa') {
    throw new Error('备份文件不是舞艺嘉学校 PWA 数据');
  }

  if (!parsed.data || parsed.data.version !== 1) {
    throw new Error('备份文件版本不正确');
  }

  return parsed;
}

export async function exportBackup(data: AppData): Promise<string> {
  return JSON.stringify(createBackupPayload(data), null, 2);
}

export async function importBackup(file: File): Promise<AppData> {
  const text = await file.text();
  return parseBackupPayload(text).data;
}
