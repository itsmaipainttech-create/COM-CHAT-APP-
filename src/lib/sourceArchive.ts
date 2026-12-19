import { supabase } from './supabase';
import type { AppRole } from '../types/database';

export const SOURCE_ARCHIVE_BUCKET = 'source-archives';
export const SOURCE_ARCHIVE_FILE_NAME = 'zacast-student-connect-source.zip';
export const SOURCE_ARCHIVE_STORAGE_PATH = `super-admin/${SOURCE_ARCHIVE_FILE_NAME}`;

export interface SourceArchiveInfo {
  fileName: string;
  sizeBytes: number;
  fileCount: number;
  createdAt: string;
  checksumSha256: string;
  source: 'server' | 'supabase';
  syncedToSupabase: boolean;
}

async function getAccessToken(): Promise<string> {
  const { data } = await supabase.auth.getSession();
  const token = data.session?.access_token;
  if (!token) {
    throw new Error('Your session expired. Please sign in again as Super Admin.');
  }
  return token;
}

function getApiBaseUrl(): string {
  const envBase = (import.meta.env.VITE_API_BASE_URL || '').trim().replace(/\/+$/, '');
  return envBase;
}

function triggerBlobDownload(blob: Blob, fileName: string): void {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = fileName;
  link.rel = 'noopener';
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  window.setTimeout(() => URL.revokeObjectURL(url), 4000);
}

async function checkSupabaseBucketArchive(): Promise<{
  exists: boolean;
  sizeBytes: number;
  createdAt: string;
  bucketReady: boolean;
}> {
  try {
    const { data, error } = await supabase.storage
      .from(SOURCE_ARCHIVE_BUCKET)
      .list('super-admin', { limit: 20 });
    if (error) {
      return { exists: false, sizeBytes: 0, createdAt: '', bucketReady: false };
    }
    const found = (data || []).find((item) => item.name === SOURCE_ARCHIVE_FILE_NAME);
    if (!found) {
      return { exists: false, sizeBytes: 0, createdAt: '', bucketReady: true };
    }
    const meta = (found.metadata || {}) as { size?: number };
    return {
      exists: true,
      sizeBytes: Number(meta.size || 0),
      createdAt: String(found.updated_at || found.created_at || new Date().toISOString()),
      bucketReady: true,
    };
  } catch {
    return { exists: false, sizeBytes: 0, createdAt: '', bucketReady: false };
  }
}

export async function fetchSourceArchiveStatus(
  globalRole: AppRole
): Promise<{ info: SourceArchiveInfo | null; supabaseBucketReady: boolean }> {
  if (globalRole !== 'super_admin') {
    return { info: null, supabaseBucketReady: false };
  }

  const [supaStatus, serverStatus] = await Promise.all([
    checkSupabaseBucketArchive(),
    (async () => {
      try {
        const token = await getAccessToken();
        const res = await fetch(`${getApiBaseUrl()}/api/admin/source-archive`, {
          headers: { Authorization: `Bearer ${token}` },
        });
        if (!res.ok) return null;
        const body = (await res.json()) as {
          ok?: boolean;
          exists?: boolean;
          archive?: Omit<SourceArchiveInfo, 'source' | 'syncedToSupabase'> | null;
        };
        return body.ok && body.exists && body.archive ? body.archive : null;
      } catch {
        return null;
      }
    })(),
  ]);

  if (serverStatus) {
    return {
      info: {
        ...serverStatus,
        source: 'server',
        syncedToSupabase: supaStatus.exists,
      },
      supabaseBucketReady: supaStatus.bucketReady,
    };
  }

  if (supaStatus.exists) {
    return {
      info: {
        fileName: SOURCE_ARCHIVE_FILE_NAME,
        sizeBytes: supaStatus.sizeBytes,
        fileCount: 0,
        createdAt: supaStatus.createdAt,
        checksumSha256: '',
        source: 'supabase',
        syncedToSupabase: true,
      },
      supabaseBucketReady: true,
    };
  }

  return { info: null, supabaseBucketReady: supaStatus.bucketReady };
}

export async function generateSourceArchive(globalRole: AppRole): Promise<SourceArchiveInfo> {
  if (globalRole !== 'super_admin') {
    throw new Error('Only Super Admins can generate the source code ZIP archive.');
  }
  const token = await getAccessToken();
  const res = await fetch(`${getApiBaseUrl()}/api/admin/source-archive/generate`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}` },
  });
  const body = (await res.json().catch(() => ({}))) as {
    ok?: boolean;
    error?: string;
    archive?: Omit<SourceArchiveInfo, 'source' | 'syncedToSupabase'>;
  };
  if (!res.ok || !body.ok || !body.archive) {
    throw new Error(body.error || 'Could not generate the source code ZIP archive.');
  }

  const supaStatus = await checkSupabaseBucketArchive();
  return {
    ...body.archive,
    source: 'server',
    syncedToSupabase: supaStatus.exists,
  };
}

export async function downloadSourceArchive(
  globalRole: AppRole,
  source: 'server' | 'supabase' = 'server'
): Promise<void> {
  if (globalRole !== 'super_admin') {
    throw new Error('Only Super Admins can download the source code ZIP archive.');
  }

  if (source === 'server') {
    try {
      const token = await getAccessToken();
      const res = await fetch(`${getApiBaseUrl()}/api/admin/source-archive/download`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (res.ok) {
        const blob = await res.blob();
        triggerBlobDownload(blob, SOURCE_ARCHIVE_FILE_NAME);
        void supabase.from('audit_logs').insert({
          action: 'source_archive_downloaded',
          target_type: 'system',
        });
        return;
      }
      if (res.status === 401 || res.status === 403) {
        const body = (await res.json().catch(() => ({}))) as { error?: string };
        throw new Error(body.error || 'Unauthorized to download source archive.');
      }
    } catch (err) {
      if (err instanceof Error && /Unauthorized|Forbidden|Super Admin/i.test(err.message)) {
        throw err;
      }
      // Fall through to Supabase Storage private bucket copy if available
    }
  }

  const { data: signed, error: signErr } = await supabase.storage
    .from(SOURCE_ARCHIVE_BUCKET)
    .createSignedUrl(SOURCE_ARCHIVE_STORAGE_PATH, 120, { download: SOURCE_ARCHIVE_FILE_NAME });

  if (signErr || !signed?.signedUrl) {
    throw new Error(
      'Source ZIP is not available from Supabase Storage yet. Run migration 008_source_archive_storage.sql and click Sync to Supabase, or download from the web dashboard.'
    );
  }

  const link = document.createElement('a');
  link.href = signed.signedUrl;
  link.download = SOURCE_ARCHIVE_FILE_NAME;
  link.rel = 'noopener';
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
}

export async function syncSourceArchiveToSupabase(globalRole: AppRole): Promise<void> {
  if (globalRole !== 'super_admin') {
    throw new Error('Only Super Admins can upload the source code ZIP archive to Supabase.');
  }
  const token = await getAccessToken();
  const res = await fetch(`${getApiBaseUrl()}/api/admin/source-archive/download`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!res.ok) {
    const body = (await res.json().catch(() => ({}))) as { error?: string };
    throw new Error(body.error || 'Generate the source code ZIP first before syncing to Supabase.');
  }
  const blob = await res.blob();
  const { error: upErr } = await supabase.storage
    .from(SOURCE_ARCHIVE_BUCKET)
    .upload(SOURCE_ARCHIVE_STORAGE_PATH, blob, {
      upsert: true,
      contentType: 'application/zip',
    });

  if (upErr) {
    throw new Error(
      /bucket|not found/i.test(upErr.message || '')
        ? 'Run supabase/migrations/008_source_archive_storage.sql in Supabase SQL Editor first to create the private Super Admin bucket.'
        : upErr.message
    );
  }
}

export async function deleteSourceArchive(globalRole: AppRole): Promise<{
  deletedServer: boolean;
  deletedSupabase: boolean;
}> {
  if (globalRole !== 'super_admin') {
    throw new Error('Only Super Admins can delete the source code ZIP archive.');
  }

  let deletedServer = false;
  let deletedSupabase = false;

  try {
    const token = await getAccessToken();
    const res = await fetch(`${getApiBaseUrl()}/api/admin/source-archive`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${token}` },
    });
    if (res.ok) {
      deletedServer = true;
    } else if (res.status === 401 || res.status === 403) {
      const body = (await res.json().catch(() => ({}))) as { error?: string };
      throw new Error(body.error || 'Unauthorized to delete source archive.');
    }
  } catch (err) {
    if (err instanceof Error && /Unauthorized|Forbidden|Super Admin/i.test(err.message)) {
      throw err;
    }
  }

  try {
    const { error } = await supabase.storage
      .from(SOURCE_ARCHIVE_BUCKET)
      .remove([SOURCE_ARCHIVE_STORAGE_PATH]);
    if (!error) {
      deletedSupabase = true;
    }
  } catch {
    // Ignore if bucket is not yet created
  }

  return { deletedServer, deletedSupabase };
}
