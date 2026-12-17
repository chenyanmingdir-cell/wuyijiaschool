import type {
  AppData,
  AppDataSync,
  AttendanceRecord,
  HomeworkRecord,
  ID,
  SyncCollection,
} from './types';

export const SYNC_COLLECTIONS: SyncCollection[] = [
  'courses',
  'classes',
  'students',
  'courseCards',
  'attendanceRecords',
  'homeworkRecords',
];

type SyncRecord = { id: ID; createdAt?: string };
type SyncEvent =
  | { type: 'put'; version: string; record: SyncRecord }
  | { type: 'delete'; version: string; id: ID };

export interface RepairSummary {
  removedAttendanceRecords: number;
  removedHomeworkRecords: number;
  recalculatedCards: number;
  normalizedMemberships: number;
}

export interface RepairResult {
  data: AppData;
  summary: RepairSummary;
}

const EMPTY_SUMMARY: RepairSummary = {
  removedAttendanceRecords: 0,
  removedHomeworkRecords: 0,
  recalculatedCards: 0,
  normalizedMemberships: 0,
};

function clone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

function stableValue(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(stableValue);
  if (value && typeof value === 'object') {
    const source = value as Record<string, unknown>;
    return Object.fromEntries(
      Object.keys(source).sort().map((key) => [key, stableValue(source[key])]),
    );
  }
  return value;
}

export function canonicalJSON(value: unknown): string {
  return JSON.stringify(stableValue(value));
}

export function normalizeBusinessDate(value: string): string {
  const text = String(value || '');
  return /^\d{4}-\d{2}-\d{2}/.test(text) ? text.slice(0, 10) : text;
}

export function attendanceBusinessKey(
  record: Pick<AttendanceRecord, 'studentId' | 'classId' | 'date'>,
): string {
  return `${record.studentId}|${record.classId}|${normalizeBusinessDate(record.date)}`;
}

export function homeworkBusinessKey(
  record: Pick<HomeworkRecord, 'studentId' | 'classId' | 'date'>,
): string {
  return `${record.studentId}|${record.classId}|${normalizeBusinessDate(record.date)}`;
}

export function makeRecordVersion(clock: number, clientId: string): string {
  return `L${String(clock).padStart(16, '0')}#${clientId}`;
}

function legacyRecordVersion(): string {
  return makeRecordVersion(0, 'legacy');
}

function emptyVersionMap(): Record<SyncCollection, Record<ID, string>> {
  return {
    courses: {},
    classes: {},
    students: {},
    courseCards: {},
    attendanceRecords: {},
    homeworkRecords: {},
  };
}

function cloneSync(sync: AppDataSync): AppDataSync {
  return clone(sync);
}

function maxVersion(versions: string[]): string {
  return versions.reduce((max, value) => value > max ? value : max, '');
}

function maxMetadataVersion(sync: AppDataSync): string {
  const values: string[] = [];
  for (const collection of SYNC_COLLECTIONS) {
    values.push(...Object.values(sync.recordVersions[collection]));
    values.push(...Object.values(sync.tombstones[collection]));
  }
  return maxVersion(values);
}

function clockFromVersion(version: string): number {
  const match = /^L(\d+)#/.exec(version);
  return match ? Number(match[1]) : 0;
}

function syncClock(sync?: AppDataSync): number {
  if (!sync) return 0;
  const metadataMax = clockFromVersion(maxMetadataVersion(sync));
  return Math.max(Number.isFinite(sync.clock) ? sync.clock : 0, metadataMax);
}

export function hasSyncMetadata(data: AppData): boolean {
  return Boolean(data.sync?.recordVersions && data.sync?.tombstones);
}

/**
 * Adds per-record versions to data created by older app versions. This is a
 * deterministic migration: two devices reading the same old cloud snapshot
 * derive the same baseline versions.
 */
export function ensureSyncMetadata(data: AppData): AppData {
  const next = clone(data);
  const source = next.sync;
  const recordVersions = source?.recordVersions ? clone(source.recordVersions) : emptyVersionMap();
  const tombstones = source?.tombstones ? clone(source.tombstones) : emptyVersionMap();

  for (const collection of SYNC_COLLECTIONS) {
    recordVersions[collection] ||= {};
    tombstones[collection] ||= {};
    for (const record of next[collection] as SyncRecord[]) {
      recordVersions[collection][record.id] ||= legacyRecordVersion();
    }
  }

  next.sync = { clock: syncClock(source), recordVersions, tombstones };
  return next;
}

function recordsById(records: SyncRecord[]): Map<ID, SyncRecord> {
  return new Map(records.map((record) => [record.id, record]));
}

function recordsForCollection(data: AppData, collection: SyncCollection): SyncRecord[] {
  return data[collection] as unknown as SyncRecord[];
}

/**
 * Compares a state transition and advances versions only for changed records.
 * Unchanged actions return the original object, so they do not cause sync churn.
 */
export function stampLocalChanges(
  previousRaw: AppData,
  nextRaw: AppData,
  clientId: string,
  now = new Date().toISOString(),
  forceAll = false,
): AppData {
  const previous = ensureSyncMetadata(previousRaw);
  const next = ensureSyncMetadata(nextRaw);
  const sync = cloneSync(next.sync!);
  const version = makeRecordVersion(Math.max(syncClock(previous.sync), syncClock(next.sync)) + 1, clientId);
  let changed = false;

  for (const collection of SYNC_COLLECTIONS) {
    const before = recordsById(recordsForCollection(previous, collection));
    const after = recordsById(recordsForCollection(next, collection));
    const ids = new Set([...before.keys(), ...after.keys()]);

    for (const id of ids) {
      const oldRecord = before.get(id);
      const newRecord = after.get(id);

      if (oldRecord && newRecord) {
        if (forceAll || canonicalJSON(oldRecord) !== canonicalJSON(newRecord)) {
          sync.recordVersions[collection][id] = version;
          delete sync.tombstones[collection][id];
          changed = true;
        }
      } else if (oldRecord) {
        sync.recordVersions[collection][id] = version;
        sync.tombstones[collection][id] = version;
        changed = true;
      } else if (newRecord) {
        sync.recordVersions[collection][id] = version;
        delete sync.tombstones[collection][id];
        changed = true;
      }
    }
  }

  if (!changed) return previousRaw;

  next.sync = sync;
  next.sync.clock = clockFromVersion(version);
  next.updatedAt = now;
  return next;
}

function eventFor(
  collection: SyncCollection,
  id: ID,
  data: AppData,
  sync: AppDataSync,
): SyncEvent | null {
  const record = recordsForCollection(data, collection).find((item) => item.id === id);
  const recordVersion = sync.recordVersions[collection][id]
    || (record ? legacyRecordVersion() : '');
  const deletedVersion = sync.tombstones[collection][id] || '';

  if (record && recordVersion >= deletedVersion) {
    return { type: 'put', version: recordVersion, record };
  }
  if (deletedVersion) return { type: 'delete', version: deletedVersion, id };
  return null;
}

function chooseEvent(left: SyncEvent, right: SyncEvent): SyncEvent {
  if (left.version !== right.version) return left.version > right.version ? left : right;
  if (left.type !== right.type) return left.type === 'delete' ? left : right;
  if (left.type === 'put' && right.type === 'put') {
    return canonicalJSON(left.record) >= canonicalJSON(right.record) ? left : right;
  }
  return left;
}

function mergeNotes(records: AttendanceRecord[] | HomeworkRecord[]): string {
  return [...new Set(records
    .map((record) => 'note' in record ? record.note : record.content)
    .map((value) => value?.trim() ?? '')
    .filter(Boolean))]
    .join('；');
}

function normalizeMemberships(data: AppData): number {
  const students = new Map(data.students.map((student) => [student.id, student]));
  const classes = new Map(data.classes.map((schoolClass) => [schoolClass.id, schoolClass]));
  const relations = new Set<string>();

  for (const schoolClass of data.classes) {
    for (const studentId of schoolClass.studentIds) {
      if (students.has(studentId)) relations.add(`${schoolClass.id}|${studentId}`);
    }
  }
  for (const student of data.students) {
    for (const classId of student.classIds) {
      if (classes.has(classId)) relations.add(`${classId}|${student.id}`);
    }
  }

  let normalized = 0;
  for (const schoolClass of data.classes) {
    const desired = [
      ...schoolClass.studentIds.filter((id) => relations.has(`${schoolClass.id}|${id}`)),
      ...data.students
        .map((student) => student.id)
        .filter((id) => !schoolClass.studentIds.includes(id) && relations.has(`${schoolClass.id}|${id}`)),
    ];
    const unique = [...new Set(desired)];
    if (canonicalJSON(unique) !== canonicalJSON(schoolClass.studentIds)) {
      schoolClass.studentIds = unique;
      normalized += 1;
    }
  }
  for (const student of data.students) {
    const desired = [
      ...student.classIds.filter((id) => relations.has(`${id}|${student.id}`)),
      ...data.classes
        .map((schoolClass) => schoolClass.id)
        .filter((id) => !student.classIds.includes(id) && relations.has(`${id}|${student.id}`)),
    ];
    const unique = [...new Set(desired)];
    if (canonicalJSON(unique) !== canonicalJSON(student.classIds)) {
      student.classIds = unique;
      normalized += 1;
    }
  }
  return normalized;
}

function recalculateCardUsage(data: AppData): number {
  const counts = new Map<ID, number>();
  for (const record of data.attendanceRecords) {
    if (record.status === '出勤' && record.courseCardId) {
      counts.set(record.courseCardId, (counts.get(record.courseCardId) ?? 0) + 1);
    }
  }

  let changed = 0;
  for (const card of data.courseCards) {
    const expected = counts.get(card.id) ?? 0;
    if (card.usedClasses !== expected) {
      card.usedClasses = expected;
      changed += 1;
    }
  }
  return changed;
}

function cleanupDuplicateRecords<T extends AttendanceRecord | HomeworkRecord>(
  records: T[],
  businessKey: (record: T) => string,
  mergeWinner: (winner: T, group: T[]) => void,
): { records: T[]; removed: number } {
  const groups = new Map<string, T[]>();
  for (const record of records) {
    const key = businessKey(record);
    const group = groups.get(key) ?? [];
    group.push(record);
    groups.set(key, group);
  }

  let removed = 0;
  const kept: T[] = [];
  for (const group of groups.values()) {
    if (group.length === 1) {
      kept.push(group[0]);
      continue;
    }

    const ordered = [...group].sort((a, b) =>
      (a.createdAt || '').localeCompare(b.createdAt || '') || a.id.localeCompare(b.id)
    );
    const winner = clone(ordered[0]);
    removed += ordered.length - 1;
    mergeWinner(winner, ordered);
    kept.push(winner);
  }
  return { records: kept, removed };
}

function cleanupPlainData(dataRaw: AppData): { data: AppData; summary: RepairSummary } {
  const data = clone(dataRaw);
  const summary = { ...EMPTY_SUMMARY };

  for (const record of data.attendanceRecords) {
    record.date = normalizeBusinessDate(record.date);
    if (record.status !== '出勤') record.courseCardId = null;
  }
  for (const record of data.homeworkRecords) {
    record.date = normalizeBusinessDate(record.date);
  }

  const attendance = cleanupDuplicateRecords(
    data.attendanceRecords,
    (record) => attendanceBusinessKey(record),
    (winner, group) => {
      winner.note = mergeNotes(group);
      if (winner.status !== '出勤') winner.courseCardId = null;
    },
  );
  data.attendanceRecords = attendance.records;
  summary.removedAttendanceRecords = attendance.removed;

  const homework = cleanupDuplicateRecords(
    data.homeworkRecords,
    (record) => homeworkBusinessKey(record),
    (winner, group) => {
      winner.content = mergeNotes(group);
    },
  );
  data.homeworkRecords = homework.records;
  summary.removedHomeworkRecords = homework.removed;

  summary.normalizedMemberships = normalizeMemberships(data);
  summary.recalculatedCards = recalculateCardUsage(data);
  return { data, summary };
}

export function repairAppData(
  data: AppData,
  clientId: string,
  now = new Date().toISOString(),
): RepairResult {
  const prepared = ensureSyncMetadata(data);
  const cleaned = cleanupPlainData(prepared);
  const repaired = stampLocalChanges(prepared, cleaned.data, clientId, now);
  return { data: repaired, summary: cleaned.summary };
}

export function attachExistingStudent(
  data: AppData,
  classId: ID,
  studentId: ID,
): AppData {
  const schoolClass = data.classes.find((item) => item.id === classId);
  const student = data.students.find((item) => item.id === studentId);
  if (!schoolClass || !student) return data;
  if (schoolClass.studentIds.includes(studentId) && student.classIds.includes(classId)) return data;

  return {
    ...data,
    classes: data.classes.map((item) => item.id === classId
      ? { ...item, studentIds: [...new Set([...item.studentIds, studentId])] }
      : item),
    students: data.students.map((item) => item.id === studentId
      ? { ...item, classIds: [...new Set([...item.classIds, classId])] }
      : item),
  };
}

export function detachStudentFromClass(
  data: AppData,
  classId: ID,
  studentId: ID,
): AppData {
  const schoolClass = data.classes.find((item) => item.id === classId);
  const student = data.students.find((item) => item.id === studentId);
  if (!schoolClass || !student) return data;

  return {
    ...data,
    classes: data.classes.map((item) => item.id === classId
      ? { ...item, studentIds: item.studentIds.filter((id) => id !== studentId) }
      : item),
    students: data.students.map((item) => item.id === studentId
      ? { ...item, classIds: item.classIds.filter((id) => id !== classId) }
      : item),
  };
}

/**
 * Deletes the teaching container and its attendance/homework, but preserves
 * learner identities and purchased course cards.
 */
export function deleteClassPreservingLearnersAndCards(
  data: AppData,
  classId: ID,
): AppData {
  if (!data.classes.some((item) => item.id === classId)) return data;
  return {
    ...data,
    classes: data.classes.filter((item) => item.id !== classId),
    students: data.students.map((student) => ({
      ...student,
      classIds: student.classIds.filter((id) => id !== classId),
    })),
    attendanceRecords: data.attendanceRecords.filter((record) => record.classId !== classId),
    homeworkRecords: data.homeworkRecords.filter((record) => record.classId !== classId),
  };
}

function mergeMeta(
  local: AppDataSync,
  remote: AppDataSync,
): AppDataSync {
  const result = cloneSync(local);
  for (const collection of SYNC_COLLECTIONS) {
    for (const [id, version] of Object.entries(remote.recordVersions[collection])) {
      if (!result.recordVersions[collection][id] || version > result.recordVersions[collection][id]) {
        result.recordVersions[collection][id] = version;
      }
    }
    for (const [id, version] of Object.entries(remote.tombstones[collection])) {
      if (!result.tombstones[collection][id] || version > result.tombstones[collection][id]) {
        result.tombstones[collection][id] = version;
      }
    }
  }
  return result;
}

/**
 * Record-level last-writer-wins merge. Deletions carry tombstones, different
 * records are unioned, and counters/relationships are derived after merging.
 */
export function mergeAppData(localRaw: AppData, remoteRaw: AppData): AppData {
  const local = ensureSyncMetadata(localRaw);
  const remote = ensureSyncMetadata(remoteRaw);
  const merged = clone(local);
  merged.updatedAt = local.updatedAt >= remote.updatedAt ? local.updatedAt : remote.updatedAt;
  const originalSync = mergeMeta(local.sync!, remote.sync!);
  const sync = cloneSync(originalSync);
  sync.clock = Math.max(syncClock(local.sync), syncClock(remote.sync));

  for (const collection of SYNC_COLLECTIONS) {
    const ids = new Set<ID>([
      ...recordsForCollection(local, collection).map((record) => record.id),
      ...recordsForCollection(remote, collection).map((record) => record.id),
      ...Object.keys(local.sync!.recordVersions[collection]),
      ...Object.keys(remote.sync!.recordVersions[collection]),
      ...Object.keys(local.sync!.tombstones[collection]),
      ...Object.keys(remote.sync!.tombstones[collection]),
    ]);

    const records: SyncRecord[] = [];
    sync.recordVersions[collection] = {};
    sync.tombstones[collection] = {};

    for (const id of ids) {
      const left = eventFor(collection, id, local, local.sync!);
      const right = eventFor(collection, id, remote, remote.sync!);
      const winner = left && right ? chooseEvent(left, right) : left ?? right;
      if (!winner) continue;

      sync.recordVersions[collection][id] = winner.version;
      if (winner.type === 'put') {
        records.push(clone(winner.record));
      } else {
        sync.tombstones[collection][id] = winner.version;
      }
    }
    (merged[collection] as unknown as SyncRecord[]) = records;
  }

  const mergeClock = sync.clock + 1;
  const mergeVersion = makeRecordVersion(mergeClock, 'merge');
  let mergeAdvanced = false;
  merged.sync = sync;

  // Natural-key dedupe after the CRDT merge. This catches two devices creating
  // a record for the same student/class/day concurrently.
  const dedupeCollection = (
    collection: 'attendanceRecords' | 'homeworkRecords',
    keyOf: (record: AttendanceRecord | HomeworkRecord) => string,
  ) => {
    const groups = new Map<string, Array<AttendanceRecord | HomeworkRecord>>();
    for (const record of merged[collection]) {
      const key = keyOf(record);
      const group = groups.get(key) ?? [];
      group.push(record);
      groups.set(key, group);
    }
    const kept: Array<AttendanceRecord | HomeworkRecord> = [];
    for (const group of groups.values()) {
      if (group.length === 1) {
        kept.push(group[0]);
        continue;
      }
      const ordered = [...group].sort((a, b) => {
        const va = sync.recordVersions[collection][a.id] || '';
        const vb = sync.recordVersions[collection][b.id] || '';
        return vb.localeCompare(va) || a.id.localeCompare(b.id);
      });
      const winner = clone(ordered[0]) as AttendanceRecord | HomeworkRecord;
      if ('courseCardId' in winner) {
        winner.note = mergeNotes(ordered as AttendanceRecord[]);
        if (winner.status !== '出勤') winner.courseCardId = null;
      } else {
        winner.content = mergeNotes(ordered as HomeworkRecord[]);
      }
      winner.date = normalizeBusinessDate(winner.date);
      sync.recordVersions[collection][winner.id] = mergeVersion;
      for (const loser of ordered.slice(1)) {
        sync.tombstones[collection][loser.id] = mergeVersion;
      }
      mergeAdvanced = true;
      kept.push(winner);
    }
    (merged[collection] as Array<AttendanceRecord | HomeworkRecord>) = kept;
  };

  dedupeCollection('attendanceRecords', (record) => attendanceBusinessKey(record as AttendanceRecord));
  dedupeCollection('homeworkRecords', (record) => homeworkBusinessKey(record as HomeworkRecord));

  if (normalizeMemberships(merged) > 0) {
    for (const schoolClass of merged.classes) sync.recordVersions.classes[schoolClass.id] = mergeVersion;
    for (const student of merged.students) sync.recordVersions.students[student.id] = mergeVersion;
    mergeAdvanced = true;
  }
  if (recalculateCardUsage(merged) > 0) {
    for (const card of merged.courseCards) sync.recordVersions.courseCards[card.id] = mergeVersion;
    mergeAdvanced = true;
  }
  if (mergeAdvanced) sync.clock = mergeClock;

  return merged;
}

export function appDataEqual(left: AppData, right: AppData): boolean {
  const normalize = (data: AppData) => ({
    ...ensureSyncMetadata(data),
    courses: [...data.courses].sort((a, b) => a.id.localeCompare(b.id)),
    classes: [...data.classes].sort((a, b) => a.id.localeCompare(b.id)).map((item) => ({
      ...item,
      studentIds: [...item.studentIds].sort(),
    })),
    students: [...data.students].sort((a, b) => a.id.localeCompare(b.id)).map((item) => ({
      ...item,
      classIds: [...item.classIds].sort(),
    })),
    courseCards: [...data.courseCards].sort((a, b) => a.id.localeCompare(b.id)),
    attendanceRecords: [...data.attendanceRecords].sort((a, b) => a.id.localeCompare(b.id)),
    homeworkRecords: [...data.homeworkRecords].sort((a, b) => a.id.localeCompare(b.id)),
  });
  return canonicalJSON(normalize(left)) === canonicalJSON(normalize(right));
}

export function createSyncSummary(data: AppData): RepairSummary {
  return cleanupPlainData(data).summary;
}
