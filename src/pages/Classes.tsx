import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useAppContext } from '../context/AppContext';
import type { AttendanceStatus, AttendanceRecord, HomeworkRecord, HomeworkStatus, ID, SchoolClass, Student } from '../types';
import { formatDate, formatMonth, isoDateOnly, sortCourseCardsFIFO, startOfMonth, addMonths, totalRemainingForCourse, uid, weekdayLabel } from '../utils';
import Empty from '../components/Empty';
import { IconClipboard, IconPen } from '../components/Icons';

// ============================================================
// Stack-based navigation state
// ============================================================

type Screen =
  | { name: 'classList' }
  | { name: 'createClass' }
  | { name: 'classDetail'; classId: ID }
  | { name: 'addStudent'; classId: ID }
  | { name: 'studentDetail'; classId?: ID; studentId: ID }
  | { name: 'purchaseCard'; classId?: ID; studentId: ID; courseId?: ID };

export default function Classes() {
  const { state } = useAppContext();
  const [stack, setStack] = useState<Screen[]>([{ name: 'classList' }]);
  const current = stack[stack.length - 1];

  const push = (s: Screen) => setStack((prev) => [...prev, s]);
  const pop = () => setStack((prev) => (prev.length > 1 ? prev.slice(0, -1) : prev));
  const topTitle = (s: Screen) => {
    switch (s.name) {
      case 'classList': return '班级';
      case 'createClass': return '新增班级';
      case 'classDetail': return '班级管理';
      case 'addStudent': return '新增学员';
      case 'studentDetail': return '学员详情';
      case 'purchaseCard': return '购买课时';
      default: return '';
    }
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
      {/* Header with back arrow */}
      {stack.length > 1 ? (
        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <button className="ghost" onClick={pop} style={{ padding: '8px 12px', fontSize: 14 }}>← 返回</button>
          <h2 style={{ margin: 0, fontSize: 18 }}>{topTitle(current)}</h2>
        </div>
      ) : null}

      {current.name === 'classList' && <ClassListScreen push={push} />}
      {current.name === 'createClass' && <CreateClassScreen pop={pop} />}
      {current.name === 'classDetail' && <ClassDetailScreen classId={(current as any).classId} push={push} />}
      {current.name === 'addStudent' && <AddStudentScreen classId={(current as any).classId} pop={pop} />}
      {current.name === 'studentDetail' && <StudentDetailScreen classId={(current as any).classId} studentId={(current as any).studentId} push={push} />}
      {current.name === 'purchaseCard' && <PurchaseCardScreen classId={(current as any).classId} studentId={(current as any).studentId} courseId={(current as any).courseId} pop={pop} />}
    </div>
  );
}

// ============================================================
// Screen 1: CLASS LIST
// ============================================================

function ClassListScreen({ push }: { push(s: Screen): void }) {
  const { state, setClassId } = useAppContext();
  const { data } = state;
  const courses = data.courses;
  const [viewTab, setViewTab] = useState<'classes' | 'students'>('classes');

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
      {/* Tab toggle */}
      <div style={{ textAlign: 'center' }}>
        <button
          onClick={() => setViewTab('classes')}
          style={{
            border: 'none', background: 'transparent', fontSize: 16,
            fontWeight: viewTab === 'classes' ? 700 : 400,
            color: viewTab === 'classes' ? 'var(--text)' : 'var(--muted)',
            padding: '8px 20px', cursor: 'pointer',
            borderBottom: viewTab === 'classes' ? '2px solid var(--primary)' : '2px solid transparent',
          }}
        >班级</button>
        <button
          onClick={() => setViewTab('students')}
          style={{
            border: 'none', background: 'transparent', fontSize: 16,
            fontWeight: viewTab === 'students' ? 700 : 400,
            color: viewTab === 'students' ? 'var(--text)' : 'var(--muted)',
            padding: '8px 20px', cursor: 'pointer',
            borderBottom: viewTab === 'students' ? '2px solid var(--primary)' : '2px solid transparent',
          }}
        >学员</button>
      </div>

      {viewTab === 'classes' ? (
        <article className="panel">
          <div className="panel-head">
            <h2>班级</h2>
            <button className="primary" onClick={() => push({ name: 'createClass' })}>新增班级</button>
          </div>

          <div className="cards">
            {data.classes.length === 0 ? (
              <Empty text="还没有班级。" actionLabel="新增班级" onAction={() => push({ name: 'createClass' })} />
            ) : null}
            {data.classes.map((c) => {
              const co = courses.find((cc) => cc.id === c.courseId);
              return (
                <button
                  key={c.id}
                  className="mini-card"
                  onClick={() => { setClassId(c.id); push({ name: 'classDetail', classId: c.id }); }}
                >
                  <div className="mini-card-title">
                    <strong>{c.name}</strong>
                    <span>{co?.name ?? '未绑定课程'}</span>
                  </div>
                  <div className="row">
                    <span>学员人数 {c.studentIds.length}</span>
                    <span>{formatDate(c.createdAt)}</span>
                  </div>
                </button>
              );
            })}
          </div>
        </article>
      ) : (
        <StudentListScreen push={push} />
      )}
    </div>
  );
}

// ============================================================
// Screen 1b: STUDENT LIST (all students)
// ============================================================

function StudentListScreen({ push }: { push(s: Screen): void }) {
  const { state } = useAppContext();
  const { data } = state;

  return (
    <article className="panel">
      <div className="panel-head">
        <h2>全部学员</h2>
        <span className="muted">{data.students.length} 人</span>
      </div>

      <div className="cards">
        {data.students.length === 0 ? (
          <Empty text="还没有学员。请先在班级中新增学员。" />
        ) : null}
        {data.students.map((student) => {
          const classNames = student.classIds
            .map((cid) => data.classes.find((c) => c.id === cid)?.name ?? '')
            .filter(Boolean)
            .join('、');
          // Total remaining across all course cards
          const totalPending = data.courseCards
            .filter((cc) => cc.studentId === student.id)
            .reduce((a, b) => a + b.purchasedClasses - b.usedClasses, 0);
          return (
            <button
              key={student.id}
              className="mini-card"
              onClick={() => push({ name: 'studentDetail', studentId: student.id })}
            >
              <div className="mini-card-title">
                <strong>{student.name}</strong>
                <span>{totalPending >= 0 ? `剩余 ${totalPending} 节` : `欠课 ${Math.abs(totalPending)} 节`}</span>
              </div>
              <div className="row">
                <span className="muted" style={{ fontSize: 12 }}>
                  {classNames || '暂无班级'}
                </span>
                <span style={{ fontSize: 12, color: 'var(--muted)' }}>
                  {student.classIds.length} 个班级
                </span>
              </div>
            </button>
          );
        })}
      </div>
    </article>
  );
}

// ============================================================
// Screen 2: CREATE CLASS
// ============================================================

function CreateClassScreen({ pop }: { pop(): void }) {
  const { state, createClass } = useAppContext();
  const { data } = state;
  const courses = data.courses;

  const [name, setName] = useState('');
  const [courseId, setCourseId] = useState('');
  const [newCourseName, setNewCourseName] = useState('');

  const handleSave = () => {
    createClass(name, courseId, newCourseName);
    pop();
  };

  return (
    <article className="panel">
      <div className="form-grid">
        <label>
          <span>班级名称</span>
          <input value={name} onChange={(e) => setName(e.target.value)} placeholder="例如 幼小衔接暑假班" />
        </label>

        <label>
          <span>绑定已有课程</span>
          <select value={courseId} onChange={(e) => setCourseId(e.target.value)}>
            <option value="">选择已有课程</option>
            {courses.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </select>
        </label>

        <label>
          <span>或者新建课程</span>
          <input value={newCourseName} onChange={(e) => setNewCourseName(e.target.value)} placeholder="例如 舞蹈、衔接" />
          <div className="field-hint">不填则自动用班级名称创建课程</div>
        </label>
      </div>

      <div className="actions-row">
        <button className="primary" onClick={handleSave} disabled={!name.trim()}>保存</button>
        <button className="ghost" onClick={pop}>取消</button>
      </div>
    </article>
  );
}

// ============================================================
// Screen 3: CLASS DETAIL (management)
// ============================================================

function ClassDetailScreen({ classId, push }: { classId: ID; push(s: Screen): void }) {
  const { state, updateClass, deleteClass } = useAppContext();
  const { data } = state;
  const cls = data.classes.find((c) => c.id === classId);
  const courses = data.courses;

  const [editName, setEditName] = useState(cls?.name ?? '');
  const [editingClass, setEditingClass] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  if (!cls) return <Empty text="班级不存在。" />;

  const course = courses.find((c) => c.id === cls.courseId);

  const classStudents = cls.studentIds
    .map((sid) => data.students.find((s) => s.id === sid))
    .filter((s): s is Student => Boolean(s));

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
      {/* Class info: compact read-only by default */}
      <article className="panel">
        <div className="panel-head">
          <div>
            <h2>{cls.name}</h2>
          </div>
          {!editingClass ? (
            <button className="ghost" style={{ fontSize: 13, padding: '6px 12px' }}
              onClick={() => { setEditName(cls.name); setEditingClass(true); }}
            >编辑</button>
          ) : (
            <button className="ghost" style={{ fontSize: 12 }} onClick={() => setEditingClass(false)}>收起</button>
          )}
        </div>
        <p className="row" style={{ marginBottom: 4 }}>
          <span>{course?.name ?? '未绑定课程'}</span>
          <span className="muted">学员人数 {cls.studentIds.length} 人</span>
        </p>
        <p className="muted" style={{ fontSize: 12, marginBottom: editingClass ? 12 : 0 }}>{formatDate(cls.createdAt)}</p>

        {editingClass ? (
          <>
            <div className="form-grid">
              <label>
                <span>班级名称</span>
                <input value={editName} onChange={(e) => setEditName(e.target.value)} />
              </label>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 5 }}>
                <span style={{ fontSize: 13, color: 'var(--muted)' }}>绑定课程（不可更改）</span>
                <div style={{
                  padding: '10px 12px', borderRadius: 10, fontSize: 15,
                  background: 'var(--surface-2)',
                  color: 'var(--muted)', minHeight: 42, display: 'flex', alignItems: 'center',
                }}>
                  {course?.name ?? '未绑定课程'}
                </div>
                <div className="field-hint">课程绑定后在设置页可修改课程名称</div>
              </div>
            </div>
            <div className="actions-row">
              <button className="primary" onClick={() => { updateClass(cls.id, editName, cls.courseId); setEditingClass(false); }}>保存</button>
              <button className="ghost danger" onClick={() => setConfirmDelete(true)}>删除班级</button>
            </div>
          </>
        ) : null}
      </article>

      {/* Add Student button */}
      <div className="actions-row" style={{ justifyContent: 'flex-end' }}>
        <button className="ghost" onClick={() => push({ name: 'addStudent', classId: cls.id })}>+ 新增学员</button>
      </div>

      {/* Student roster */}
      <article className="panel">
        <div className="panel-head"><h2>学员列表</h2></div>
        <div className="cards">
          {classStudents.length === 0 ? <Empty text="当前班级还没有学员。" /> : null}
          {classStudents.map((student) => {
            const remaining = totalRemainingForCourse(data, student.id, cls.courseId);
            return (
              <button
                key={student.id}
                className="mini-card"
                onClick={() => push({ name: 'studentDetail', classId: cls.id, studentId: student.id })}
              >
                <div className="mini-card-title">
                  <strong>{student.name}</strong>
                  <span>{remaining >= 0 ? `剩余 ${remaining} 节` : `欠课 ${Math.abs(remaining)} 节`}</span>
                </div>
                <div className="row">
                  <span>{student.phone || '无电话'}</span>
                  <span style={{ fontSize: 11, color: 'var(--muted)' }}>点击查看详情 ▶</span>
                </div>
              </button>
            );
          })}
        </div>
      </article>
      {confirmDelete ? (
        <div className="sheet-backdrop" onClick={() => setConfirmDelete(false)}>
          <div className="sheet" onClick={(e) => e.stopPropagation()}>
            <div className="sheet-head">
              <button className="ghost" onClick={() => setConfirmDelete(false)}>取消</button>
              <strong>确认删除班级</strong>
              <div />
            </div>
            <p style={{ textAlign: 'center', color: 'var(--muted)', lineHeight: 1.7 }}>
              删除“{cls.name}”会清除该班级的考勤和作业，且无法撤销。学员档案和已购买的课程卡会保留。确定继续吗？
            </p>
            <button
              className="primary full"
              style={{ background: 'var(--danger)' }}
              onClick={() => {
                setConfirmDelete(false);
                deleteClass(cls.id);
              }}
            >
              确认删除
            </button>
          </div>
        </div>
      ) : null}
    </div>
  );
}

// ============================================================
// Screen 3b: ADD STUDENT
// ============================================================

function AddStudentScreen({ classId, pop }: { classId: ID; pop(): void }) {
  const { state, createStudent, attachStudent } = useAppContext();
  const { data } = state;
  const cls = data.classes.find((c) => c.id === classId);

  const [newStuName, setNewStuName] = useState('');
  const [newStuPhone, setNewStuPhone] = useState('');
  const [newStuNote, setNewStuNote] = useState('');
  const [purchaseCnt, setPurchaseCnt] = useState('24');
  const [existStuId, setExistStuId] = useState('');
  const submitted = useRef(false);
  if (!cls) return <Empty text="班级不存在。" />;

  const otherStudents = data.students.filter((s) => !cls.studentIds.includes(s.id));

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
      <article className="panel">
        <div className="panel-head"><h2>新增学员</h2></div>
        <p className="muted" style={{ marginBottom: 12 }}>
          这里会创建一位全新的学员。已有学员升级或转班，请使用下方“加入已有学员”。
        </p>
        <div className="form-grid">
          <label><span>姓名</span><input value={newStuName} onChange={(e) => setNewStuName(e.target.value)} placeholder="学员姓名" /></label>
          <label><span>电话</span><input value={newStuPhone} onChange={(e) => setNewStuPhone(e.target.value)} placeholder="手机号" /></label>
          <label><span>备注</span><input value={newStuNote} onChange={(e) => setNewStuNote(e.target.value)} placeholder="备注" /></label>
          <label><span>购买课时</span><input value={purchaseCnt} onChange={(e) => setPurchaseCnt(e.target.value)} inputMode="numeric" /></label>
        </div>
        <button className="primary" onClick={() => {
          if (submitted.current) return;
          submitted.current = true;
          createStudent(cls.id, newStuName, newStuPhone, newStuNote, Number(purchaseCnt || 0));
          pop();
        }} disabled={submitted.current || !newStuName.trim()}>新增学员</button>
      </article>

      {otherStudents.length > 0 ? (
        <article className="panel">
          <div className="panel-head"><h2>加入已有学员（升级 / 转班）</h2></div>
          <p className="muted" style={{ marginBottom: 12 }}>
            保留原班级和历史记录，只把这位学员加入当前班级。升级到不同课程时，还需要为新课购买课程卡。
          </p>
          <label>
            <select value={existStuId} onChange={(e) => setExistStuId(e.target.value)}>
              <option value="">选择学员</option>
              {otherStudents.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                  {s.phone ? ` · ${s.phone}` : ''}
                  {s.classIds.length > 0
                    ? ` · ${s.classIds.map(id => data.classes.find(c => c.id === id)?.name).filter(Boolean).join('、')}`
                    : ' · 暂无班级'}
                </option>
              ))}
            </select>
          </label>
          <div className="actions-row" style={{ marginTop: 10 }}>
            <button className="ghost" disabled={!existStuId} onClick={() => {
              if (submitted.current) return;
              submitted.current = true;
              attachStudent(cls.id, existStuId);
              pop();
            }}>加入当前班级</button>
          </div>
        </article>
      ) : null}
    </div>
  );
}

// ============================================================
// Screen 4: STUDENT DETAIL
// ============================================================

function StudentDetailScreen({ classId, studentId, push }: { classId?: ID; studentId: ID; push(s: Screen): void }) {
  const { state, openStudentCalendar, deleteCard, removeStudent, updateStudent } = useAppContext();
  const { data } = state;
  const student = data.students.find((s) => s.id === studentId);
  const [showEdit, setShowEdit] = useState(false);
  const [edName, setEdName] = useState(student?.name ?? '');
  const [edPhone, setEdPhone] = useState(student?.phone ?? '');
  const [edNote, setEdNote] = useState(student?.note ?? '');
  if (!student) return <Empty text="学员不存在。" />;

  // All course cards for this student, grouped by course
  const allCards = data.courseCards.filter((cc) => cc.studentId === studentId);
  const totalPurchased = allCards.reduce((a, b) => a + b.purchasedClasses, 0);
  const totalUsed = allCards.reduce((a, b) => a + b.usedClasses, 0);
  const totalRemaining = totalPurchased - totalUsed;

  // Per-course grouping
  const courseGroups: { courseId: ID; courseName: string; classIds: ID[]; cards: typeof allCards }[] = [];
  const seen = new Set<ID>();
  for (const cc of allCards) {
    if (seen.has(cc.courseId)) continue;
    seen.add(cc.courseId);
    const course = data.courses.find((c) => c.id === cc.courseId);
    const cardsForCourse = allCards.filter((c) => c.courseId === cc.courseId);
    const classIdsForCourse = student.classIds.filter((cid) => {
      const cls = data.classes.find((c) => c.id === cid);
      return cls?.courseId === cc.courseId;
    });
    courseGroups.push({ courseId: cc.courseId, courseName: course?.name ?? '未知课程', classIds: classIdsForCourse, cards: cardsForCourse });
  }
  // Also include classes without cards
  for (const cid of student.classIds) {
    const cls = data.classes.find((c) => c.id === cid);
    if (!cls) continue;
    if (!seen.has(cls.courseId)) {
      seen.add(cls.courseId);
      const course = data.courses.find((c) => c.id === cls.courseId);
      courseGroups.push({ courseId: cls.courseId, courseName: course?.name ?? '未知课程', classIds: [cid], cards: [] });
    }
  }

  // Attendance summary per course
  const attByCourse: Record<ID, { attend: number; leave: number }> = {};
  for (const r of data.attendanceRecords) {
    if (r.studentId !== studentId) continue;
    if (!attByCourse[r.courseId]) attByCourse[r.courseId] = { attend: 0, leave: 0 };
    if (r.status === '出勤') attByCourse[r.courseId].attend++;
    else if (r.status === '请假') attByCourse[r.courseId].leave++;
  }

  const hwByCourse: Record<ID, { done: number; undone: number }> = {};
  for (const r of data.homeworkRecords) {
    if (r.studentId !== studentId) continue;
    if (!hwByCourse[r.courseId]) hwByCourse[r.courseId] = { done: 0, undone: 0 };
    if (r.status === '已提交') hwByCourse[r.courseId].done++;
    else hwByCourse[r.courseId].undone++;
  }

  // All classes this student is in
  const studentClasses = student.classIds
    .map((cid) => data.classes.find((c) => c.id === cid))
    .filter((c): c is NonNullable<typeof c> => Boolean(c));

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
      {/* Student info */}
      <article className="panel">
        <div className="panel-head">
          <div>
            <h2>{student.name}</h2>
            <p className="muted">{studentClasses.map((c) => c.name).join('、') || '暂无班级'}</p>
          </div>
          <button className="ghost" style={{ fontSize: 13 }} onClick={() => { setEdName(student.name); setEdPhone(student.phone); setEdNote(student.note); setShowEdit(true); }}>编辑资料</button>
        </div>

        <div className="stats">
          <Stat label="累计购买" value={totalPurchased} />
          <Stat label="已用课时" value={totalUsed} />
          <Stat label="剩余课时" value={totalRemaining} />
        </div>

        <div className="row" style={{ fontSize: 13 }}>
          <span>电话：{student.phone || '未填写'}</span>
        </div>
        <div className="row" style={{ fontSize: 13, marginTop: 4 }}>
          <span>备注：{student.note || '无'}</span>
        </div>
      </article>

      {/* Per-course sections */}
      {courseGroups.map((group) => {
        const att = attByCourse[group.courseId] ?? { attend: 0, leave: 0 };
        const hw = hwByCourse[group.courseId] ?? { done: 0, undone: 0 };
        const groupPurch = group.cards.reduce((a, b) => a + b.purchasedClasses, 0);
        const groupUsed = group.cards.reduce((a, b) => a + b.usedClasses, 0);
        const groupRemaining = groupPurch - groupUsed;

        return (
          <article className="panel" key={group.courseId}>
            <div className="panel-head">
              <h2>{group.courseName}</h2>
              <span className="muted">{group.classIds.map((cid) => data.classes.find((c) => c.id === cid)?.name ?? '').join('、')}</span>
            </div>

            <div className="stats" style={{ marginBottom: 10 }}>
              <Stat label="购买" value={groupPurch} />
              <Stat label="已用" value={groupUsed} />
              <Stat label="剩余" value={groupRemaining} />
            </div>

            <div className="row" style={{ fontSize: 12, marginBottom: 8 }}>
              <span>考勤：出 {att.attend} · 假 {att.leave}</span>
              <span>作业：交 {hw.done} · 未交 {hw.undone}</span>
            </div>

            {group.cards.length > 0 ? (
              <div className="cards">
                {group.cards.map((cc) => (
                  <div key={cc.id} className="sub-card" style={{ padding: '10px 14px' }}>
                    <div className="row">
                      <span>{formatDate(cc.purchasedAt)}</span>
                      <span>购 {cc.purchasedClasses} 节</span>
                    </div>
                    <div className="row" style={{ marginTop: 2 }}>
                      <span className="muted">已用 {cc.usedClasses} 节</span>
                      {(() => { const r = cc.purchasedClasses - cc.usedClasses; return <span>{r >= 0 ? `剩余 ${r} 节` : `欠课 ${Math.abs(r)} 节`}</span>; })()}
                    </div>
                    {cc.usedClasses === 0 ? (
                      <button className="ghost danger" style={{ marginTop: 6, fontSize: 11, padding: '4px 10px' }}
                        onClick={() => {
                          if (window.confirm('确认删除这张尚未使用的购课记录吗？')) deleteCard(cc.id);
                        }}>删除</button>
                    ) : null}
                  </div>
                ))}
              </div>
            ) : (
              <p className="muted" style={{ fontSize: 12 }}>暂无购课记录</p>
            )}

            <div className="actions-row" style={{ marginTop: 10 }}>
              <button className="ghost" style={{ fontSize: 12, padding: '6px 12px' }} onClick={() => push({
                name: 'purchaseCard',
                studentId,
                classId: group.classIds[0] ?? undefined,
                courseId: group.courseId,
              })}>购买课时</button>
            </div>
          </article>
        );
      })}

      {/* Actions */}
      <article className="panel">
        <div className="panel-head"><h2>快捷操作</h2></div>
        <div className="actions-row">
          <button className="ghost" onClick={() => openStudentCalendar(studentId)}>考勤日历</button>
          {classId ? (
            <button className="ghost danger" onClick={() => {
              const className = data.classes.find((item) => item.id === classId)?.name ?? '当前班级';
              if (window.confirm(`确认将 ${student.name} 移出“${className}”吗？学员档案、课程卡和历史记录都会保留。`)) {
                removeStudent(classId, studentId);
              }
            }}>移出本班</button>
          ) : null}
        </div>
      </article>

      {/* Edit modal */}
      {showEdit ? (
        <div className="sheet-backdrop" onClick={() => setShowEdit(false)}>
          <div className="sheet" onClick={(e) => e.stopPropagation()}>
            <div className="sheet-head">
              <button className="ghost" onClick={() => setShowEdit(false)}>取消</button>
              <strong>编辑学员</strong>
              <button className="primary" onClick={() => { updateStudent(studentId, edName, edPhone, edNote); setShowEdit(false); }}>保存</button>
            </div>
            <div className="form-grid">
              <label><span>姓名</span><input value={edName} onChange={(e) => setEdName(e.target.value)} /></label>
              <label><span>电话</span><input value={edPhone} onChange={(e) => setEdPhone(e.target.value)} placeholder="手机号" /></label>
              <label><span>备注</span><input value={edNote} onChange={(e) => setEdNote(e.target.value)} placeholder="备注" /></label>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}

// ============================================================
// Screen 5: PURCHASE CARD
// ============================================================

function PurchaseCardScreen({ classId: _classId, studentId, courseId, pop }: {
  classId?: ID; studentId: ID; courseId?: ID; pop(): void;
}) {
  const { state, purchaseCard } = useAppContext();
  const { data } = state;
  const student = data.students.find((s) => s.id === studentId);
  const [amount, setAmount] = useState('24');
  const [purchasedAt, setPurchasedAt] = useState(isoDateOnly(new Date()));
  const [selCourseId, setSelectedCourseId] = useState(courseId ?? data.courses[0]?.id ?? '');
  const submitted = useRef(false);

  const course = data.courses.find((c) => c.id === selCourseId);

  return (
    <article className="panel">
      <div className="panel-head">
        <div>
          <h2>{student?.name ?? '学员'}</h2>
          <p className="muted">{course?.name ?? ''}</p>
        </div>
      </div>

      <div className="form-grid">
        <label>
          <span>购买课程</span>
          <select value={selCourseId} onChange={(e) => setSelectedCourseId(e.target.value)}>
            {data.courses.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </select>
        </label>
        <label>
          <span>购买日期</span>
          <input type="date" value={purchasedAt} onChange={(e) => setPurchasedAt(e.target.value)} />
        </label>
        <label>
          <span>购买课时数</span>
          <input value={amount} onChange={(e) => setAmount(e.target.value)} inputMode="numeric" placeholder="例如 24" />
        </label>
      </div>

      <div className="actions-row">
        <button className="primary" onClick={() => {
          if (submitted.current) return;
          submitted.current = true;
          purchaseCard(studentId, selCourseId, purchasedAt, Number(amount || 0));
          pop();
        }} disabled={submitted.current || !amount || Number(amount) <= 0 || !selCourseId}>确认购买</button>
        <button className="ghost" onClick={pop}>取消</button>
      </div>
    </article>
  );
}

// ============================================================
// Screen 6: STUDENT CALENDAR (Personal Page: Attendance + Homework)
// ============================================================

export function StudentCalendarScreen({ studentId }: { studentId: ID }) {
  const { state } = useAppContext();
  const { data } = state;
  const student = data.students.find((s) => s.id === studentId);

  const [monthCursor, setMonthCursor] = useState(() => startOfMonth(new Date()));
  const [selectedDate, setSelectedDate] = useState(isoDateOnly(new Date()));
  const [activeTab, setActiveTab] = useState<'attendance' | 'homework'>('attendance');

  // Build a map: dateStr → set of statuses for that day (for colored dots)
  const dayStatusMap = useMemo(() => {
    const map: Record<string, { att: Set<AttendanceStatus>; hasHw: boolean }> = {};
    for (const r of data.attendanceRecords) {
      if (r.studentId !== studentId) continue;
      const d = isoDateOnly(r.date);
      if (!map[d]) map[d] = { att: new Set(), hasHw: false };
      map[d].att.add(r.status);
    }
    for (const r of data.homeworkRecords) {
      if (r.studentId !== studentId) continue;
      const d = isoDateOnly(r.date);
      if (!map[d]) map[d] = { att: new Set(), hasHw: false };
      map[d].hasHw = map[d].hasHw || r.status === '已提交';
    }
    return map;
  }, [data.attendanceRecords, data.homeworkRecords, studentId]);
  if (!student) return <Empty text="学员不存在。" />;

  const buildMonthDays = (monthStart: Date): Date[] => {
    const firstWeekday = monthStart.getDay();
    const start = new Date(monthStart);
    start.setDate(start.getDate() - firstWeekday);
    return Array.from({ length: 42 }, (_, i) => {
      const d = new Date(start);
      d.setDate(start.getDate() + i);
      return d;
    });
  };

  const monthDays = buildMonthDays(monthCursor);
  const changeMonth = (offset: number) => {
    const nextMonth = addMonths(monthCursor, offset);
    const selectedDay = Number(selectedDate.slice(8, 10)) || 1;
    const lastDay = new Date(nextMonth.getFullYear(), nextMonth.getMonth() + 1, 0).getDate();
    setMonthCursor(nextMonth);
    setSelectedDate(isoDateOnly(new Date(
      nextMonth.getFullYear(),
      nextMonth.getMonth(),
      Math.min(selectedDay, lastDay),
    )));
  };

  // Attendance & homework records for selected date
  const dayRecords = data.attendanceRecords.filter(
    (r) => r.studentId === studentId && isoDateOnly(r.date) === selectedDate
  );
  const dayHwRecords = data.homeworkRecords.filter(
    (r) => r.studentId === studentId && isoDateOnly(r.date) === selectedDate
  );

  // Classes this student belongs to
  const studentClasses = student.classIds
    .map((cid) => data.classes.find((c) => c.id === cid))
    .filter((c): c is NonNullable<typeof c> => Boolean(c));

  // Stats
  const totalRemaining = data.courseCards
    .filter((cc) => cc.studentId === studentId)
    .reduce((a, b) => a + b.purchasedClasses - b.usedClasses, 0);

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      {/* Card 1: Student Info */}
      <article className="panel">
        <div className="panel-head">
          <div>
            <h2>{student.name}</h2>
            <p style={{ fontSize: 12, color: 'var(--muted)' }}>
              {studentClasses.map((c) => c.name).join('、') || '暂无班级'}
            </p>
          </div>
        </div>
        <div className="stats" style={{ marginBottom: 0 }}>
          <div className="stat"><span>各课程剩余合计</span><strong style={totalRemaining < 0 ? { color: 'var(--danger)' } : undefined}>{totalRemaining < 0 ? `欠${Math.abs(totalRemaining)}` : totalRemaining}</strong></div>
          <div className="stat"><span>所在班级</span><strong>{studentClasses.length}</strong></div>
          <div className="stat"><span>课程卡</span><strong>{data.courseCards.filter((cc) => cc.studentId === studentId).length}</strong></div>
        </div>
      </article>

      {/* Card 2: Calendar */}
      <article className="panel">
        <div className="panel-head" style={{ justifyContent: 'center', gap: 16 }}>
          <button className="ghost" onClick={() => changeMonth(-1)} style={{ padding: '8px 12px' }}>←</button>
          <strong style={{ fontSize: 15, minWidth: 100, textAlign: 'center' }}>{formatMonth(monthCursor)}</strong>
          <button className="ghost" onClick={() => changeMonth(1)} style={{ padding: '8px 12px' }}>→</button>
        </div>

        <div className="calendar">
          {Array.from({ length: 7 }, (_, i) => weekdayLabel(i)).map((w) => (
            <div key={w} className="weekday">{w}</div>
          ))}
          {monthDays.map((day) => {
            const dayStr = isoDateOnly(day);
            const isToday = dayStr === isoDateOnly(new Date());
            const entry = dayStatusMap[dayStr];
            const isSelected = dayStr === selectedDate;
            const hasPurple = entry?.att.has('出勤');
            const hasRed = Boolean(entry?.att.has('请假'));
            const hasHw = entry?.hasHw;
            return (
              <button
                key={day.toISOString()}
                className={['day', isSelected && 'selected', isToday && 'today'].filter(Boolean).join(' ')}
                onClick={() => setSelectedDate(dayStr)}
              >
                <span>{day.getDate()}</span>
                <div className="dots">
                  {hasPurple ? <i className="dot purple" /> : null}
                  {hasRed ? <i className="dot red" /> : null}
                  {hasHw ? <i className="dot blue" /> : null}
                </div>
              </button>
            );
          })}
        </div>
      </article>

      {/* Card 3: Attendance & Homework Tabs */}
      <article className="panel">
        <div className="panel-head">
          <div className="segmented">
            <button
              className={activeTab === 'attendance' ? 'seg active' : 'seg'}
              onClick={() => setActiveTab('attendance')}
            >
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                <IconClipboard size={16} />
                考勤
              </span>
            </button>
            <button
              className={activeTab === 'homework' ? 'seg active' : 'seg'}
              onClick={() => setActiveTab('homework')}
            >
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                <IconPen size={16} />
                作业
              </span>
            </button>
          </div>
          <span style={{ fontSize: 12, color: 'var(--muted)' }}>{formatDate(selectedDate)}</span>
        </div>

        {activeTab === 'attendance' ? (
          <>
            {dayRecords.length > 0 ? (
              dayRecords.map((r) => (
                <StudentCalendarAttendanceEdit key={r.id} record={r} studentId={studentId} date={selectedDate} />
              ))
            ) : (
              <p className="muted" style={{ marginBottom: 12, fontSize: 13 }}>当日无考勤记录</p>
            )}

            {dayRecords.length > 0 ? <hr style={{ margin: '8px 0 16px', border: 'none', borderTop: '1px solid var(--separator)' }} /> : null}

            <div className="panel-head" style={{ marginBottom: 8 }}>
              <h3 style={{ fontSize: 14, fontFamily: 'var(--font-body)', fontWeight: 600 }}>新增考勤</h3>
            </div>
            <StudentCalendarQuickAdd
              key={`attendance-${studentId}-${selectedDate}`}
              studentId={studentId}
              date={selectedDate}
              studentClasses={studentClasses}
              existingRecords={dayRecords}
            />
          </>
        ) : (
          <>
            {dayHwRecords.length > 0 ? (
              dayHwRecords.map((r) => (
                <StudentCalendarHomeworkEdit key={r.id} record={r} studentId={studentId} date={selectedDate} />
              ))
            ) : (
              <p className="muted" style={{ marginBottom: 12, fontSize: 13 }}>当日无作业记录</p>
            )}

            {dayHwRecords.length > 0 ? <hr style={{ margin: '8px 0 16px', border: 'none', borderTop: '1px solid var(--separator)' }} /> : null}

            <div className="panel-head" style={{ marginBottom: 8 }}>
              <h3 style={{ fontSize: 14, fontFamily: 'var(--font-body)', fontWeight: 600 }}>新增作业</h3>
            </div>
            <StudentCalendarHomeworkQuickAdd
              key={`homework-${studentId}-${selectedDate}`}
              studentId={studentId}
              date={selectedDate}
              studentClasses={studentClasses}
              existingRecords={dayHwRecords}
            />
          </>
        )}
      </article>
    </div>
  );
}

// ---- Sub-component: display + edit existing attendance ----
function StudentCalendarAttendanceEdit({ record, studentId, date }: { record: AttendanceRecord; studentId: ID; date: string }) {
  const { state, deleteAttendance, saveAttendance } = useAppContext();
  const { data } = state;
  const cls = data.classes.find((c) => c.id === record.classId);
  const course = data.courses.find((c) => c.id === record.courseId);

  const [editing, setEditing] = useState(false);
  const [status, setStatus] = useState<AttendanceStatus>(record.status);
  const [cardId, setCardId] = useState(record.courseCardId ?? '');
  const [note, setNote] = useState(record.note);

  const courseCards = sortCourseCardsFIFO(
    data.courseCards.filter((cc) => cc.studentId === studentId && cc.courseId === record.courseId)
  );
  const selectedCardId = courseCards.some((cc) => cc.id === cardId)
    ? cardId
    : courseCards.find((cc) => cc.purchasedClasses > cc.usedClasses)?.id || courseCards[0]?.id || '';
  const resetDraft = useCallback(() => {
    setStatus(record.status);
    setCardId(record.courseCardId ?? '');
    setNote(record.note);
  }, [record.status, record.courseCardId, record.note]);

  useEffect(() => {
    resetDraft();
  }, [record.id, resetDraft]);

  const statusColor = record.status === '出勤' ? 'var(--primary)' : 'var(--danger)';

  if (!editing) {
    return (
      <div className="sub-card" style={{ padding: '12px 14px', marginBottom: 10 }}>
        <div className="row" style={{ marginBottom: 4 }}>
          <span><strong>{cls?.name ?? '未知班级'}</strong></span>
          <span style={{ fontSize: 13, color: 'var(--muted)' }}>{course?.name ?? ''}</span>
        </div>
        <div className="row" style={{ marginBottom: 4 }}>
          <span style={{ color: statusColor, fontWeight: 500, fontSize: 14 }}>状态：{record.status}</span>
          {record.courseCardId ? (
            <span style={{ fontSize: 12, color: 'var(--muted)' }}>
              课程卡：{data.courseCards.find((cc) => cc.id === record.courseCardId)?.purchasedClasses ?? '?'}节
            </span>
          ) : null}
        </div>
        {record.note ? <p style={{ fontSize: 12, color: 'var(--muted)', margin: '4px 0' }}>备注：{record.note}</p> : null}
        <div className="actions-row" style={{ marginTop: 6 }}>
          <button className="ghost" style={{ fontSize: 12, padding: '4px 10px' }} onClick={() => {
            resetDraft();
            setEditing(true);
          }}>编辑考勤</button>
          <button className="ghost danger" style={{ fontSize: 12, padding: '4px 10px' }} onClick={() => {
            if (window.confirm('确认删除这条考勤吗？出勤记录会同时返还 1 节已用课时。')) {
              deleteAttendance(record.id);
            }
          }}>删除</button>
        </div>
      </div>
    );
  }

  return (
    <div className="sub-card" style={{ padding: '12px 14px', marginBottom: 10 }}>
      <div className="row" style={{ marginBottom: 8 }}>
        <span>{cls?.name ?? '未知班级'}</span>
        <span className="muted">{course?.name ?? ''}</span>
      </div>
      <div className="form-grid">
        <label>
          <span>考勤状态</span>
          <select value={status} onChange={(e) => setStatus(e.target.value as AttendanceStatus)}>
            <option value="出勤">出勤</option>
            <option value="请假">请假</option>
          </select>
        </label>
        {status === '出勤' ? (
          <label>
            <span>扣除课时卡</span>
            <select value={selectedCardId} onChange={(e) => setCardId(e.target.value)}>
              {courseCards.length === 0 ? <option value="">暂无课时卡</option> : null}
              {courseCards.map((cc) => {
                const remaining = cc.purchasedClasses - cc.usedClasses;
                return (
                  <option key={cc.id} value={cc.id}>
                    {formatDate(cc.purchasedAt)} 购{cc.purchasedClasses}节 · {remaining >= 0 ? `剩${remaining}` : `欠${Math.abs(remaining)}`}
                  </option>
                );
              })}
            </select>
          </label>
        ) : null}
        <label>
          <span>备注</span>
          <input value={note} onChange={(e) => setNote(e.target.value)} placeholder="备注" />
        </label>
      </div>
      <div className="actions-row">
        <button className="primary" disabled={status === '出勤' && !selectedCardId} onClick={() => {
          const chosenCardId = status === '出勤' ? selectedCardId || null : null;
          saveAttendance({ id: record.id, studentId, classId: record.classId, courseId: record.courseId, date, status, courseCardId: chosenCardId, note, selectedCourseCardId: chosenCardId });
          setEditing(false);
        }}>保存</button>
        <button className="ghost" onClick={() => {
          resetDraft();
          setEditing(false);
        }}>取消</button>
      </div>
    </div>
  );
}

// ---- Sub-component: quick add attendance on student calendar ----
function StudentCalendarQuickAdd({ studentId, date, studentClasses, existingRecords }: {
  studentId: ID;
  date: string;
  studentClasses: SchoolClass[];
  existingRecords: AttendanceRecord[];
}) {
  const { state, saveAttendance } = useAppContext();
  const { data } = state;

  const [selClassId, setSelClassId] = useState(studentClasses[0]?.id ?? '');
  const [status, setStatus] = useState<AttendanceStatus>('出勤');
  const [cardId, setCardId] = useState('');
  const [note, setNote] = useState('');

  if (studentClasses.length === 0) {
    return <p className="muted">该学员尚未加入任何班级。</p>;
  }

  const activeClassId = studentClasses.some((item) => item.id === selClassId)
    ? selClassId
    : studentClasses[0].id;
  const selCourseId = studentClasses.find((c) => c.id === activeClassId)?.courseId ?? '';
  const courseCards = sortCourseCardsFIFO(
    data.courseCards.filter((cc) => cc.studentId === studentId && cc.courseId === selCourseId)
  );
  const selectedCardId = courseCards.some((cc) => cc.id === cardId)
    ? cardId
    : courseCards.find((cc) => cc.purchasedClasses > cc.usedClasses)?.id || courseCards[0]?.id || '';
  const existing = existingRecords.find((record) => record.classId === activeClassId) ?? null;

  return (
    <div className="form-grid">
      <label>
        <span>班级</span>
        <select value={activeClassId} onChange={(e) => { setSelClassId(e.target.value); setCardId(''); }}>
          {studentClasses.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
        </select>
      </label>
      {existing ? (
        <p className="muted" style={{ gridColumn: '1 / -1', margin: '4px 0' }}>
          该班级当天已有“{existing.status}”记录，请直接编辑上面的记录，避免重复扣课。
        </p>
      ) : (
        <>
          <label>
            <span>考勤状态</span>
            <select value={status} onChange={(e) => setStatus(e.target.value as AttendanceStatus)}>
              <option value="出勤">出勤</option>
              <option value="请假">请假</option>
            </select>
          </label>
          {status === '出勤' ? (
            <label>
              <span>扣除课时卡</span>
              <select value={selectedCardId} onChange={(e) => setCardId(e.target.value)}>
                {courseCards.length === 0 ? <option value="">暂无课时卡</option> : null}
                {courseCards.map((cc) => {
                  const remaining = cc.purchasedClasses - cc.usedClasses;
                  return (
                    <option key={cc.id} value={cc.id}>
                      {formatDate(cc.purchasedAt)} 购{cc.purchasedClasses}节 · {remaining >= 0 ? `剩${remaining}` : `欠${Math.abs(remaining)}`}
                    </option>
                  );
                })}
              </select>
            </label>
          ) : null}
          <label>
            <span>备注</span>
            <input value={note} onChange={(e) => setNote(e.target.value)} placeholder="备注" />
          </label>
          <button className="primary" disabled={status === '出勤' && !selectedCardId} onClick={() => saveAttendance({
            id: uid(),
            studentId,
            classId: activeClassId,
            courseId: selCourseId,
            date,
            status,
            courseCardId: status === '出勤' ? selectedCardId || null : null,
            note,
            selectedCourseCardId: status === '出勤' ? selectedCardId || null : null,
          })}>新增考勤</button>
        </>
      )}
    </div>
  );
}

// ---- Sub-component: display + edit existing homework ----
function StudentCalendarHomeworkEdit({ record, studentId, date }: { record: HomeworkRecord; studentId: ID; date: string }) {
  const { state, deleteHomework, saveHomework } = useAppContext();
  const { data } = state;
  const cls = data.classes.find((c) => c.id === record.classId);
  const course = data.courses.find((c) => c.id === record.courseId);

  const [editing, setEditing] = useState(false);
  const [status, setStatus] = useState<HomeworkStatus>(record.status);
  const [content, setContent] = useState(record.content);
  const resetDraft = useCallback(() => {
    setStatus(record.status);
    setContent(record.content);
  }, [record.status, record.content]);

  useEffect(() => {
    resetDraft();
  }, [record.id, resetDraft]);

  if (!editing) {
    return (
      <div className="sub-card" style={{ padding: '12px 14px', marginBottom: 10 }}>
        <div className="row" style={{ marginBottom: 4 }}>
          <span><strong>{cls?.name ?? '未知班级'}</strong></span>
          <span style={{ fontSize: 13, color: 'var(--muted)' }}>{course?.name ?? ''}</span>
        </div>
        <div className="row" style={{ marginBottom: 4 }}>
          <span style={{ color: record.status === '已提交' ? 'var(--primary)' : 'var(--danger)', fontWeight: 500, fontSize: 14 }}>
            状态：{record.status}
          </span>
        </div>
        {record.content ? <p style={{ fontSize: 12, color: 'var(--muted)', margin: '4px 0' }}>内容：{record.content}</p> : null}
        <div className="actions-row" style={{ marginTop: 6 }}>
          <button className="ghost" style={{ fontSize: 12, padding: '4px 10px' }} onClick={() => {
            resetDraft();
            setEditing(true);
          }}>编辑作业</button>
          <button className="ghost danger" style={{ fontSize: 12, padding: '4px 10px' }} onClick={() => {
            if (window.confirm('确认删除这条作业记录吗？')) deleteHomework(record.id);
          }}>删除</button>
        </div>
      </div>
    );
  }

  return (
    <div className="sub-card" style={{ padding: '12px 14px', marginBottom: 10 }}>
      <div className="row" style={{ marginBottom: 8 }}>
        <span>{cls?.name ?? '未知班级'}</span>
        <span className="muted">{course?.name ?? ''}</span>
      </div>
      <div className="form-grid">
        <label>
          <span>作业状态</span>
          <select value={status} onChange={(e) => setStatus(e.target.value as HomeworkStatus)}>
            <option value="已提交">已提交</option>
            <option value="未提交">未提交</option>
          </select>
        </label>
        <label>
          <span>作业内容</span>
          <textarea value={content} onChange={(e) => setContent(e.target.value)} placeholder="作业内容或备注" rows={2} />
        </label>
      </div>
      <div className="actions-row">
        <button className="primary" onClick={() => {
          saveHomework({ id: record.id, studentId, classId: record.classId, courseId: record.courseId, date, status, content });
          setEditing(false);
        }}>保存</button>
        <button className="ghost" onClick={() => {
          resetDraft();
          setEditing(false);
        }}>取消</button>
      </div>
    </div>
  );
}

// ---- Sub-component: quick add homework on student calendar ----
function StudentCalendarHomeworkQuickAdd({ studentId, date, studentClasses, existingRecords }: {
  studentId: ID;
  date: string;
  studentClasses: SchoolClass[];
  existingRecords: HomeworkRecord[];
}) {
  const { state, saveHomework } = useAppContext();
  const { data } = state;

  const [selClassId, setSelClassId] = useState(studentClasses[0]?.id ?? '');
  const [status, setStatus] = useState<HomeworkStatus>('已提交');
  const [content, setContent] = useState('');

  if (studentClasses.length === 0) {
    return <p className="muted">该学员尚未加入任何班级。</p>;
  }

  const activeClassId = studentClasses.some((item) => item.id === selClassId)
    ? selClassId
    : studentClasses[0].id;
  const selCourseId = studentClasses.find((c) => c.id === activeClassId)?.courseId ?? '';
  const existing = existingRecords.find((record) => record.classId === activeClassId) ?? null;

  return (
    <div className="form-grid">
      <label>
        <span>班级</span>
        <select value={activeClassId} onChange={(e) => setSelClassId(e.target.value)}>
          {studentClasses.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
        </select>
      </label>
      {existing ? (
        <p className="muted" style={{ gridColumn: '1 / -1', margin: '4px 0' }}>
          该班级当天已有“{existing.status}”作业记录，请直接编辑上面的记录。
        </p>
      ) : (
        <>
          <label>
            <span>作业状态</span>
            <select value={status} onChange={(e) => setStatus(e.target.value as HomeworkStatus)}>
              <option value="已提交">已提交</option>
              <option value="未提交">未提交</option>
            </select>
          </label>
          <label>
            <span>作业内容</span>
            <textarea value={content} onChange={(e) => setContent(e.target.value)} placeholder="作业内容或备注" rows={2} />
          </label>
          <button className="primary" onClick={() => saveHomework({
            id: uid(), studentId, classId: activeClassId, courseId: selCourseId, date, status, content,
          })}>新增作业</button>
        </>
      )}
    </div>
  );
}

// ============================================================
// Small stat component
// ============================================================

function Stat({ label, value }: { label: string; value: number }) {
  return (
    <div className="stat">
      <span>{label}</span>
      <strong style={value < 0 ? { color: 'var(--danger)' } : undefined}>
        {value < 0 ? `欠${Math.abs(value)}` : value}
      </strong>
    </div>
  );
}
