import { openDB, type DBSchema, type IDBPDatabase } from 'idb';
import type {
  BlobCategory,
  StoredBlobRecord,
  StudioProject,
  TestAttempt,
} from '../pdf2cbt/types';
import type { PatternModeConfig } from '../pattern-cropper/schema';

export type SavedPatternConfig = {
  id: string;
  name: string;
  config: PatternModeConfig;
  createdAt: number;
  updatedAt: number;
};

interface Pdf2CbtDBSchema extends DBSchema {
  projects: {
    key: string;
    value: StudioProject;
    indexes: { 'by-updatedAt': number };
  };
  blobs: {
    key: string;
    value: StoredBlobRecord;
    indexes: { 'by-projectId': string; 'by-category': BlobCategory };
  };
  attempts: {
    key: string;
    value: TestAttempt;
    indexes: { 'by-projectId': string; 'by-updatedAt': number };
  };
  patternConfigs: {
    key: string;
    value: SavedPatternConfig;
    indexes: { 'by-updatedAt': number };
  };
}

const DB_NAME = 'pdf2cbt-android-studio-v1';
const DB_VERSION = 2;

let dbPromise: Promise<IDBPDatabase<Pdf2CbtDBSchema>> | null = null;

export function getDb(): Promise<IDBPDatabase<Pdf2CbtDBSchema>> {
  if (typeof window === 'undefined') {
    return Promise.reject(new Error('IndexedDB is only available in the browser.'));
  }
  if (!dbPromise) {
    dbPromise = openDB<Pdf2CbtDBSchema>(DB_NAME, DB_VERSION, {
      upgrade(db) {
        if (!db.objectStoreNames.contains('projects')) {
          const pStore = db.createObjectStore('projects', { keyPath: 'id' });
          pStore.createIndex('by-updatedAt', 'updatedAt');
        }
        if (!db.objectStoreNames.contains('blobs')) {
          const bStore = db.createObjectStore('blobs', { keyPath: 'id' });
          bStore.createIndex('by-projectId', 'projectId');
          bStore.createIndex('by-category', 'category');
        }
        if (!db.objectStoreNames.contains('attempts')) {
          const aStore = db.createObjectStore('attempts', { keyPath: 'id' });
          aStore.createIndex('by-projectId', 'projectId');
          aStore.createIndex('by-updatedAt', 'updatedAt');
        }
        if (!db.objectStoreNames.contains('patternConfigs')) {
          const cStore = db.createObjectStore('patternConfigs', { keyPath: 'id' });
          cStore.createIndex('by-updatedAt', 'updatedAt');
        }
      },
    });
  }
  return dbPromise;
}

export function normalizeStorageError(err: unknown): Error {
  if (err instanceof DOMException && (err.name === 'QuotaExceededError' || err.code === 22)) {
    return new Error(
      'Device browser storage is full (QuotaExceededError). Export and delete unused projects or PDFs in Settings to free space.',
    );
  }
  if (err instanceof Error) return err;
  return new Error(String(err));
}

// =========================================================================
// Blobs
// =========================================================================

export async function putBlob(record: Omit<StoredBlobRecord, 'size' | 'createdAt'>): Promise<StoredBlobRecord> {
  try {
    const db = await getDb();
    const full: StoredBlobRecord = {
      ...record,
      size: record.blob.size,
      createdAt: Date.now(),
    };
    await db.put('blobs', full);
    return full;
  } catch (err) {
    throw normalizeStorageError(err);
  }
}

export async function getBlobRecord(blobId: string): Promise<StoredBlobRecord | undefined> {
  if (!blobId) return undefined;
  const db = await getDb();
  return db.get('blobs', blobId);
}

export async function getBlob(blobId: string): Promise<Blob | null> {
  const rec = await getBlobRecord(blobId);
  return rec ? rec.blob : null;
}

export async function getBlobsForProject(projectId: string): Promise<StoredBlobRecord[]> {
  const db = await getDb();
  return db.getAllFromIndex('blobs', 'by-projectId', projectId);
}

export async function deleteBlob(blobId: string): Promise<void> {
  if (!blobId) return;
  const db = await getDb();
  await db.delete('blobs', blobId);
}

// =========================================================================
// Projects
// =========================================================================

export async function saveProject(project: StudioProject): Promise<StudioProject> {
  try {
    const db = await getDb();
    const next: StudioProject = {
      ...project,
      updatedAt: Date.now(),
    };
    await db.put('projects', next);
    return next;
  } catch (err) {
    throw normalizeStorageError(err);
  }
}

export async function getProject(projectId: string): Promise<StudioProject | undefined> {
  const db = await getDb();
  return db.get('projects', projectId);
}

export async function listProjects(): Promise<StudioProject[]> {
  const db = await getDb();
  const all = await db.getAllFromIndex('projects', 'by-updatedAt');
  return all.reverse();
}

export async function duplicateProject(projectId: string): Promise<StudioProject | null> {
  try {
    const original = await getProject(projectId);
    if (!original) return null;
    const db = await getDb();
    const origBlobs = await db.getAllFromIndex('blobs', 'by-projectId', projectId);

    const newProjectId = crypto.randomUUID();
    const blobIdMap = new Map<string, string>();
    const now = Date.now();

    for (const b of origBlobs) {
      const newBlobId = crypto.randomUUID();
      blobIdMap.set(b.id, newBlobId);
      await db.put('blobs', {
        ...b,
        id: newBlobId,
        projectId: newProjectId,
        createdAt: now,
      });
    }

    const cloned: StudioProject = {
      ...structuredClone(original),
      id: newProjectId,
      name: `${original.name} (Copy)`,
      sourcePdfBlobId: original.sourcePdfBlobId ? blobIdMap.get(original.sourcePdfBlobId) ?? null : null,
      answerKeyPdfBlobId: original.answerKeyPdfBlobId
        ? blobIdMap.get(original.answerKeyPdfBlobId) ?? null
        : null,
      questions: original.questions.map((q) => ({
        ...structuredClone(q),
        id: crypto.randomUUID(),
        parts: q.parts.map((p) => ({
          ...structuredClone(p),
          id: crypto.randomUUID(),
          blobId: p.blobId ? blobIdMap.get(p.blobId) ?? '' : '',
        })),
      })),
      createdAt: now,
      updatedAt: now,
    };

    await db.put('projects', cloned);
    return cloned;
  } catch (err) {
    throw normalizeStorageError(err);
  }
}

export async function deleteProject(projectId: string): Promise<void> {
  const db = await getDb();
  const tx = db.transaction(['projects', 'blobs', 'attempts'], 'readwrite');

  await tx.objectStore('projects').delete(projectId);

  const blobKeys = await tx.objectStore('blobs').index('by-projectId').getAllKeys(projectId);
  for (const key of blobKeys) {
    await tx.objectStore('blobs').delete(key);
  }

  const attemptKeys = await tx.objectStore('attempts').index('by-projectId').getAllKeys(projectId);
  for (const key of attemptKeys) {
    await tx.objectStore('attempts').delete(key);
  }

  await tx.done;
}

// =========================================================================
// Pattern Cropper Configs (saved in IndexedDB, fully offline)
// =========================================================================

export async function savePatternConfig(
  config: Omit<SavedPatternConfig, 'createdAt' | 'updatedAt'> & { createdAt?: number },
): Promise<SavedPatternConfig> {
  const db = await getDb();
  const now = Date.now();
  const full: SavedPatternConfig = {
    ...config,
    createdAt: config.createdAt ?? now,
    updatedAt: now,
  };
  await db.put('patternConfigs', full);
  return full;
}

export async function getPatternConfig(id: string): Promise<SavedPatternConfig | undefined> {
  const db = await getDb();
  return db.get('patternConfigs', id);
}

export async function listPatternConfigs(): Promise<SavedPatternConfig[]> {
  const db = await getDb();
  const all = await db.getAllFromIndex('patternConfigs', 'by-updatedAt');
  return all.reverse();
}

export async function deletePatternConfig(id: string): Promise<void> {
  const db = await getDb();
  await db.delete('patternConfigs', id);
}

// =========================================================================
// Attempts
// =========================================================================

export async function saveAttempt(attempt: TestAttempt): Promise<TestAttempt> {
  try {
    const db = await getDb();
    const next: TestAttempt = {
      ...attempt,
      updatedAt: Date.now(),
    };
    await db.put('attempts', next);
    return next;
  } catch (err) {
    throw normalizeStorageError(err);
  }
}

export async function getAttempt(attemptId: string): Promise<TestAttempt | undefined> {
  const db = await getDb();
  return db.get('attempts', attemptId);
}

export async function listAttempts(): Promise<TestAttempt[]> {
  const db = await getDb();
  const all = await db.getAllFromIndex('attempts', 'by-updatedAt');
  return all.reverse();
}

export async function listAttemptsForProject(projectId: string): Promise<TestAttempt[]> {
  const db = await getDb();
  const all = await db.getAllFromIndex('attempts', 'by-projectId', projectId);
  return all.sort((a, b) => b.updatedAt - a.updatedAt);
}

export async function deleteAttempt(attemptId: string): Promise<void> {
  const db = await getDb();
  await db.delete('attempts', attemptId);
}

// =========================================================================
// Maintenance & Storage Usage
// =========================================================================

export type StorageUsageStats = {
  projectCount: number;
  attemptCount: number;
  pdfCount: number;
  pdfBytes: number;
  imageCount: number;
  imageBytes: number;
  otherBlobBytes: number;
  metadataBytesEstimate: number;
  totalAppBytes: number;
  browserUsageBytes: number | null;
  browserQuotaBytes: number | null;
};

export async function getStorageUsage(): Promise<StorageUsageStats> {
  const db = await getDb();
  const [projects, attempts] = await Promise.all([db.getAll('projects'), db.getAll('attempts')]);

  let pdfCount = 0;
  let pdfBytes = 0;
  let imageCount = 0;
  let imageBytes = 0;
  let otherBlobBytes = 0;

  // Iterate cursor so we don't load all blob ArrayBuffers simultaneously into RAM
  const tx = db.transaction('blobs', 'readonly');
  let cursor = await tx.store.openCursor();
  while (cursor) {
    const val = cursor.value;
    const sz = val.size || val.blob?.size || 0;
    if (val.category === 'source-pdf' || val.category === 'answer-key-pdf') {
      pdfCount++;
      pdfBytes += sz;
    } else if (val.category === 'question-image') {
      imageCount++;
      imageBytes += sz;
    } else {
      otherBlobBytes += sz;
    }
    cursor = await cursor.continue();
  }
  await tx.done;

  const metadataBytesEstimate =
    new Blob([JSON.stringify(projects)]).size + new Blob([JSON.stringify(attempts)]).size;
  const totalAppBytes = pdfBytes + imageBytes + otherBlobBytes + metadataBytesEstimate;

  let browserUsageBytes: number | null = null;
  let browserQuotaBytes: number | null = null;
  if (typeof navigator !== 'undefined' && navigator.storage && navigator.storage.estimate) {
    try {
      const est = await navigator.storage.estimate();
      browserUsageBytes = est.usage ?? null;
      browserQuotaBytes = est.quota ?? null;
    } catch {
      // ignore on unsupported browsers
    }
  }

  return {
    projectCount: projects.length,
    attemptCount: attempts.length,
    pdfCount,
    pdfBytes,
    imageCount,
    imageBytes,
    otherBlobBytes,
    metadataBytesEstimate,
    totalAppBytes,
    browserUsageBytes,
    browserQuotaBytes,
  };
}

export async function clearOrphanBlobs(): Promise<{ removedCount: number; freedBytes: number }> {
  const db = await getDb();
  const projects = await db.getAll('projects');
  const referenced = new Set<string>();
  for (const p of projects) {
    if (p.sourcePdfBlobId) referenced.add(p.sourcePdfBlobId);
    if (p.answerKeyPdfBlobId) referenced.add(p.answerKeyPdfBlobId);
    for (const q of p.questions) {
      for (const part of q.parts) {
        if (part.blobId) referenced.add(part.blobId);
      }
    }
  }

  let removedCount = 0;
  let freedBytes = 0;
  const tx = db.transaction('blobs', 'readwrite');
  let cursor = await tx.store.openCursor();
  while (cursor) {
    if (!referenced.has(cursor.key)) {
      removedCount++;
      freedBytes += cursor.value.size || 0;
      await cursor.delete();
    }
    cursor = await cursor.continue();
  }
  await tx.done;
  return { removedCount, freedBytes };
}

export async function clearAllData(): Promise<void> {
  const db = await getDb();
  const tx = db.transaction(['projects', 'blobs', 'attempts'], 'readwrite');
  await Promise.all([
    tx.objectStore('projects').clear(),
    tx.objectStore('blobs').clear(),
    tx.objectStore('attempts').clear(),
  ]);
  await tx.done;
}

export async function sha256Hex(buffer: ArrayBuffer): Promise<string> {
  if (typeof crypto !== 'undefined' && crypto.subtle) {
    const hashBuffer = await crypto.subtle.digest('SHA-256', buffer);
    return Array.from(new Uint8Array(hashBuffer))
      .map((b) => b.toString(16).padStart(2, '0'))
      .join('');
  }
  // Fallback non-cryptographic digest if insecure context disables crypto.subtle
  const bytes = new Uint8Array(buffer);
  let h1 = 0xdeadbeef;
  let h2 = 0x41c6ce57;
  for (let i = 0; i < bytes.length; i += Math.max(1, Math.floor(bytes.length / 8192))) {
    h1 = Math.imul(h1 ^ bytes[i], 2654435761);
    h2 = Math.imul(h2 ^ bytes[i], 1597334677);
  }
  return `${(h1 >>> 0).toString(16).padStart(8, '0')}${(h2 >>> 0).toString(16).padStart(8, '0')}`.repeat(4);
}

export function createEmptyProject(params: {
  name: string;
  durationMinutes?: number;
  defaultMarks?: { cm: number; pm: number; im: number };
  defaultSubject?: string;
  defaultSection?: string;
  sourceMode?: 'pdf' | 'images-only';
}): StudioProject {
  const now = Date.now();
  const defaultSubject = params.defaultSubject || 'Physics';
  const defaultSection = params.defaultSection || `${defaultSubject} Section 1`;
  return {
    id: crypto.randomUUID(),
    name: params.name.trim() || 'Untitled JEE Test',
    durationMinutes: params.durationMinutes ?? 180,
    sourcePdfBlobId: null,
    sourcePdfName: null,
    sourcePdfPageCount: 0,
    pdfFileHash: '',
    answerKeyPdfBlobId: null,
    answerKeyPdfName: null,
    answerKeyPdfPageCount: 0,
    defaultSubject,
    defaultSection,
    defaultMarks: params.defaultMarks ?? { cm: 4, pm: 0, im: -1 },
    subjects: ['Physics', 'Chemistry', 'Mathematics'],
    sections: [
      { subject: 'Physics', section: 'Physics Section 1', optionalQuestions: 0 },
      { subject: 'Chemistry', section: 'Chemistry Section 1', optionalQuestions: 0 },
      { subject: 'Mathematics', section: 'Mathematics Section 1', optionalQuestions: 0 },
    ],
    questions: [],
    sourceMode: params.sourceMode ?? 'pdf',
    createdAt: now,
    updatedAt: now,
  };
}
