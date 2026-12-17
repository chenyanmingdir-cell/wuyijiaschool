import test from 'node:test';
import assert from 'node:assert/strict';
import {
  appDataEqual,
  attachExistingStudent,
  attendanceBusinessKey,
  deleteClassPreservingLearnersAndCards,
  detachStudentFromClass,
  ensureSyncMetadata,
  mergeAppData,
  repairAppData,
  stampLocalChanges,
} from '../src/domain.ts';
import type { AppData, AttendanceRecord } from '../src/types.ts';

function attendance(id: string, overrides: Partial<AttendanceRecord> = {}): AttendanceRecord {
  return {
    id,
    studentId: 'student-1',
    classId: 'class-1',
    courseId: 'course-1',
    date: '2026-12-17',
    status: '出勤',
    courseCardId: 'card-1',
    note: '',
    createdAt: '2026-12-17T09:00:00.000Z',
    ...overrides,
  };
}

function fixture(): AppData {
  return {
    version: 1,
    app_name: 'wuyijiaschool',
    updatedAt: '2026-12-17T09:00:00.000Z',
    courses: [{ id: 'course-1', name: '舞蹈', createdAt: '2026-01-01T00:00:00.000Z' }],
    classes: [{
      id: 'class-1',
      name: '花信班',
      courseId: 'course-1',
      createdAt: '2026-01-01T00:00:00.000Z',
      studentIds: ['student-1', 'student-2'],
    }],
    students: [
      { id: 'student-1', name: '甲', phone: '', note: '', createdAt: '2026-01-01T00:00:00.000Z', classIds: ['class-1'] },
      { id: 'student-2', name: '乙', phone: '', note: '', createdAt: '2026-01-01T00:00:00.000Z', classIds: ['class-1'] },
    ],
    courseCards: [
      { id: 'card-1', studentId: 'student-1', courseId: 'course-1', purchasedAt: '2026-01-01', purchasedClasses: 10, usedClasses: 0, createdAt: '2026-01-01T00:00:00.000Z' },
      { id: 'card-2', studentId: 'student-2', courseId: 'course-1', purchasedAt: '2026-01-01', purchasedClasses: 10, usedClasses: 0, createdAt: '2026-01-01T00:00:00.000Z' },
    ],
    attendanceRecords: [],
    homeworkRecords: [],
  };
}

test('repair keeps one attendance per student, class and day and refunds duplicate usage', () => {
  const data = fixture();
  const first = attendance('attendance-1', { note: '第一次备注' });
  const second = attendance('attendance-2', {
    note: '第二次备注',
    createdAt: '2026-12-17T09:00:03.000Z',
  });
  data.attendanceRecords = [first, second];
  data.courseCards[0].usedClasses = 2;

  const result = repairAppData(data, 'test-client', '2026-12-17T10:00:00.000Z');
  assert.equal(result.summary.removedAttendanceRecords, 1);
  assert.equal(result.data.attendanceRecords.length, 1);
  assert.equal(result.data.attendanceRecords[0].id, 'attendance-1');
  assert.equal(result.data.attendanceRecords[0].note, '第一次备注；第二次备注');
  assert.equal(result.data.courseCards[0].usedClasses, 1);
  assert.ok(result.data.sync?.tombstones.attendanceRecords['attendance-2']);
});

test('natural attendance keys normalize timestamps to the business date', () => {
  assert.equal(
    attendanceBusinessKey(attendance('a', { date: '2026-12-17T15:30:00.000Z' })),
    'student-1|class-1|2026-12-17',
  );
});

test('concurrent attendance for different students and cards merge without losing either edit', () => {
  const base = ensureSyncMetadata(fixture());
  const localRaw = structuredClone(base);
  localRaw.attendanceRecords.push(attendance('local-attendance'));
  localRaw.courseCards[0].usedClasses = 1;
  // Wall clocks are deliberately far apart: sync ordering must not depend on them.
  const local = stampLocalChanges(base, localRaw, 'phone-a', '2099-01-01T00:00:00.000Z');

  const remoteRaw = structuredClone(base);
  remoteRaw.attendanceRecords.push(attendance('remote-attendance', {
    studentId: 'student-2',
    courseCardId: 'card-2',
  }));
  remoteRaw.courseCards[1].usedClasses = 1;
  const remote = stampLocalChanges(base, remoteRaw, 'phone-b', '2000-01-01T00:00:00.000Z');

  const merged = mergeAppData(local, remote);
  assert.deepEqual(
    merged.attendanceRecords.map((record) => record.id).sort(),
    ['local-attendance', 'remote-attendance'],
  );
  assert.equal(merged.courseCards.find((card) => card.id === 'card-1')?.usedClasses, 1);
  assert.equal(merged.courseCards.find((card) => card.id === 'card-2')?.usedClasses, 1);
  assert.equal(local.sync?.clock, 1);
  assert.equal(remote.sync?.clock, 1);
  assert.equal(merged.sync?.clock, 1);
});

test('concurrent duplicate attendance created on two phones merges to one record and one charge', () => {
  const base = ensureSyncMetadata(fixture());

  const localRaw = structuredClone(base);
  localRaw.attendanceRecords.push(attendance('phone-a-record'));
  localRaw.courseCards[0].usedClasses = 1;
  const local = stampLocalChanges(base, localRaw, 'phone-a', '2026-12-17T10:00:00.000Z');

  const remoteRaw = structuredClone(base);
  remoteRaw.attendanceRecords.push(attendance('phone-b-record', {
    createdAt: '2026-12-17T10:00:00.100Z',
  }));
  remoteRaw.courseCards[0].usedClasses = 1;
  const remote = stampLocalChanges(base, remoteRaw, 'phone-b', '2026-12-17T10:00:00.100Z');

  const merged = mergeAppData(local, remote);
  assert.equal(merged.attendanceRecords.length, 1);
  assert.equal(merged.courseCards[0].usedClasses, 1);
  const loser = merged.attendanceRecords[0].id === 'phone-a-record'
    ? 'phone-b-record'
    : 'phone-a-record';
  assert.ok(merged.sync?.tombstones.attendanceRecords[loser]);
});

test('deletion tombstones propagate and are not resurrected by an older remote copy', () => {
  const base = ensureSyncMetadata(fixture());
  const withAttendanceRaw = structuredClone(base);
  withAttendanceRaw.attendanceRecords.push(attendance('attendance-1'));
  withAttendanceRaw.courseCards[0].usedClasses = 1;
  const withAttendance = stampLocalChanges(base, withAttendanceRaw, 'phone-a', '2026-12-17T10:00:00.000Z');

  const afterDeleteRaw = structuredClone(withAttendance);
  afterDeleteRaw.attendanceRecords = [];
  afterDeleteRaw.courseCards[0].usedClasses = 0;
  const afterDelete = stampLocalChanges(
    withAttendance,
    afterDeleteRaw,
    'phone-a',
    '2026-12-17T10:01:00.000Z',
  );

  const merged = mergeAppData(afterDelete, withAttendance);
  assert.equal(merged.attendanceRecords.length, 0);
  assert.ok(merged.sync?.tombstones.attendanceRecords['attendance-1']);
});

test('a newer edit wins over an older delete and remains idempotent', () => {
  const base = ensureSyncMetadata(fixture());
  const withAttendanceRaw = structuredClone(base);
  withAttendanceRaw.attendanceRecords.push(attendance('attendance-1'));
  withAttendanceRaw.courseCards[0].usedClasses = 1;
  const withAttendance = stampLocalChanges(base, withAttendanceRaw, 'phone-a', '2026-12-17T10:00:00.000Z');

  const deleteRaw = structuredClone(withAttendance);
  deleteRaw.attendanceRecords = [];
  deleteRaw.courseCards[0].usedClasses = 0;
  const deleted = stampLocalChanges(withAttendance, deleteRaw, 'phone-a', '2026-12-17T10:01:00.000Z');

  const editRaw = structuredClone(withAttendance);
  editRaw.attendanceRecords[0].note = '更新备注';
  const edited = stampLocalChanges(withAttendance, editRaw, 'phone-b', '2026-12-17T10:02:00.000Z');

  const merged = mergeAppData(deleted, edited);
  assert.equal(merged.attendanceRecords.length, 1);
  assert.equal(merged.attendanceRecords[0].note, '更新备注');
  assert.ok(appDataEqual(merged, mergeAppData(merged, deleted)));
});

test('repair recalculates retained card usage after a class and its attendance are deleted', () => {
  const data = fixture();
  data.classes.push({
    id: 'class-2',
    name: '同课程二班',
    courseId: 'course-1',
    createdAt: '2026-01-01T00:00:00.000Z',
    studentIds: ['student-1'],
  });
  data.students[0].classIds.push('class-2');
  data.attendanceRecords.push(attendance('attendance-1'));
  data.courseCards[0].usedClasses = 1;

  data.classes = data.classes.filter((item) => item.id !== 'class-1');
  data.students[0].classIds = data.students[0].classIds.filter((id) => id !== 'class-1');
  data.attendanceRecords = data.attendanceRecords.filter((record) => record.classId !== 'class-1');

  const result = repairAppData(data, 'phone-a', '2026-12-17T10:00:00.000Z');
  assert.equal(result.data.courseCards.find((card) => card.id === 'card-1')?.usedClasses, 0);
  assert.deepEqual(result.data.students.find((student) => student.id === 'student-1')?.classIds, ['class-2']);
});

test('forced replacement tombstones removed records and gives imported records new versions', () => {
  const previous = ensureSyncMetadata(fixture());
  const replacement = fixture();
  replacement.students = replacement.students.filter((student) => student.id !== 'student-1');
  replacement.classes[0].studentIds = ['student-2'];
  replacement.courseCards = replacement.courseCards.filter((card) => card.id !== 'card-1');

  const imported = stampLocalChanges(
    previous,
    { ...replacement, sync: undefined },
    'phone-a',
    '2026-12-17T11:00:00.000Z',
    true,
  );
  assert.ok(imported.sync?.tombstones.students['student-1']);
  assert.ok(imported.sync?.tombstones.courseCards['card-1']);
  assert.match(imported.sync!.recordVersions.students['student-2'], /#phone-a$/);
});

test('adding an existing student to a new class is explicit and idempotent', () => {
  const data = fixture();
  data.classes.push({
    id: 'class-2',
    name: '升级班',
    courseId: 'course-1',
    createdAt: '2026-02-01T00:00:00.000Z',
    studentIds: [],
  });

  const added = attachExistingStudent(data, 'class-2', 'student-1');
  const twice = attachExistingStudent(added, 'class-2', 'student-1');
  assert.deepEqual(twice.classes.find((item) => item.id === 'class-2')?.studentIds, ['student-1']);
  assert.deepEqual(twice.students.find((item) => item.id === 'student-1')?.classIds, ['class-1', 'class-2']);
  assert.equal(twice.students.length, data.students.length);
});

test('removing a student from the only class keeps the learner, cards and history', () => {
  const data = fixture();
  data.attendanceRecords.push(attendance('attendance-1'));
  data.courseCards[0].usedClasses = 1;

  const detached = detachStudentFromClass(data, 'class-1', 'student-1');
  assert.ok(detached.students.some((item) => item.id === 'student-1'));
  assert.deepEqual(detached.students.find((item) => item.id === 'student-1')?.classIds, []);
  assert.ok(detached.courseCards.some((card) => card.id === 'card-1'));
  assert.equal(detached.attendanceRecords.length, 1);
});

test('deleting a class preserves learner identities and purchased cards while refunding removed usage', () => {
  const data = fixture();
  data.attendanceRecords.push(attendance('attendance-1'));
  data.courseCards[0].usedClasses = 1;

  const withoutClass = deleteClassPreservingLearnersAndCards(data, 'class-1');
  const repaired = repairAppData(withoutClass, 'phone-a', '2026-12-17T10:00:00.000Z').data;
  assert.ok(repaired.students.some((item) => item.id === 'student-1'));
  assert.deepEqual(repaired.students.find((item) => item.id === 'student-1')?.classIds, []);
  assert.ok(repaired.courseCards.some((card) => card.id === 'card-1'));
  assert.equal(repaired.courseCards.find((card) => card.id === 'card-1')?.usedClasses, 0);
  assert.equal(repaired.attendanceRecords.length, 0);
});
