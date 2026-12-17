import { supabase } from './supabase';
import type { AppData, Workspace } from './types';
import { APP_NAME } from './types';

export { supabase };

type DbWorkspace = { id: string; name: string; data: AppData; created_at: string };

export class WorkspaceConflictError extends Error {
  constructor() {
    super('云端数据已被另一台设备更新');
    this.name = 'WorkspaceConflictError';
  }
}

function toWorkspace(db: DbWorkspace): Workspace {
  return {
    id: db.id,
    name: db.name,
    data: db.data,
    createdAt: db.created_at,
  };
}

function isValidAppData(data: any): data is AppData {
  return (
    data &&
    typeof data === 'object' &&
    data.version === 1 &&
    Array.isArray(data.classes) &&
    Array.isArray(data.students) &&
    Array.isArray(data.courses) &&
    Array.isArray(data.courseCards) &&
    Array.isArray(data.attendanceRecords) &&
    Array.isArray(data.homeworkRecords)
  );
}

function belongsToThisApp(data: any): boolean {
  // If app_name is not set (legacy data), assume it belongs to this app
  if (!data.app_name) return true;
  return data.app_name === APP_NAME;
}

// ============================================================
// Workspaces
// ============================================================

export async function listWorkspaces(): Promise<Workspace[]> {
  const { data, error } = await supabase
    .from('workspaces')
    .select('*')
    .order('created_at', { ascending: true });

  if (error) throw error;
  return (data as DbWorkspace[])
    .map(toWorkspace)
    .filter((ws) => {
      if (!belongsToThisApp(ws.data)) {
        console.warn('[db] 跳过其他应用的工作区:', ws.id, ws.name);
        return false;
      }
      if (!isValidAppData(ws.data)) {
        console.warn('[db] 跳过数据格式不兼容的工作区:', ws.id, ws.name);
        return false;
      }
      return true;
    });
}

export async function getWorkspace(id: string): Promise<Workspace | null> {
  const { data, error } = await supabase
    .from('workspaces')
    .select('*')
    .eq('id', id)
    .maybeSingle();

  if (error) throw error;
  if (!data) return null;

  const workspace = toWorkspace(data as DbWorkspace);
  if (!belongsToThisApp(workspace.data) || !isValidAppData(workspace.data)) {
    throw new Error('当前数据版本格式不兼容');
  }
  return workspace;
}

export async function createWorkspace(name: string, initialData: AppData): Promise<Workspace> {
  const { crypto } = window;
  const id = crypto?.randomUUID?.() ?? `${Date.now()}-${Math.random().toString(36).slice(2)}`;

  const { data, error } = await supabase
    .from('workspaces')
    .insert({ id, name, data: initialData, created_at: new Date().toISOString() })
    .select()
    .single();

  if (error) throw error;
  return toWorkspace(data as DbWorkspace);
}

export async function saveWorkspace(
  id: string,
  name: string,
  data: AppData,
  expectedRevision?: string,
): Promise<Workspace> {
  const base = supabase
    .from('workspaces')
    .update({ name, data, created_at: new Date().toISOString() })
    .eq('id', id);
  const query = expectedRevision ? base.eq('created_at', expectedRevision) : base;
  const { data: rows, error } = await query.select('*');

  if (error) throw error;
  if (!rows?.length) throw new WorkspaceConflictError();
  return toWorkspace(rows[0] as DbWorkspace);
}

export async function deleteWorkspace(id: string): Promise<void> {
  const { error } = await supabase
    .from('workspaces')
    .delete()
    .eq('id', id);

  if (error) throw error;
}
