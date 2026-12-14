import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Download,
  Edit3,
  ExternalLink,
  Eye,
  EyeOff,
  FileSpreadsheet,
  FileText,
  Image as ImageIcon,
  Pin,
  PinOff,
  Plus,
  Search,
  Trash2,
  Upload,
  X,
  AlertCircle,
} from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import {
  DEFAULT_CS_DEPARTMENT,
  formatFileSize,
  formatTimeShort,
  getAllowedDocumentExtensions,
  getLatestAppRelease,
  isAllowedDocumentFile,
  isEntityVisibleToUser,
  normalizeStrictProgrammeLevel,
  supabase,
  triggerRemotePush,
} from '../lib/supabase';
import { extractSupabaseErrorMessage, validateDocumentTitle } from '../lib/validation';
import {
  batchSignStorageUrls,
  compressImageForFastUpload,
  getCachedSignedUrl,
  signSingleStorageUrl,
  triggerFastDownloadLink,
} from '../lib/mediaSpeed';
import type {
  AppReleaseRecord,
  AppRole,
  DepartmentRecord,
  DocumentCategory,
  DocumentRecord,
  Profile,
} from '../types/database';

interface DocumentsPanelProps {
  currentUser: Profile;
  globalRole: AppRole;
  isOnline: boolean;
  departments?: DepartmentRecord[];
}

type FormatFilter = 'all' | 'pdf' | 'doc' | 'ppt' | 'xls' | 'image';

const DOCS_CACHE_PREFIX = 'zacast_cache_documents_v2_';
const CATS_CACHE_KEY = 'zacast_cache_doc_cats_v1';
const APK_CACHE_KEY = 'zacast_cache_latest_apk_v1';

export const DocumentsPanel: React.FC<DocumentsPanelProps> = ({
  currentUser,
  globalRole,
  isOnline,
  departments = [DEFAULT_CS_DEPARTMENT],
}) => {
  const isSuperAdmin = globalRole === 'super_admin';
  const myStrictLevel = normalizeStrictProgrammeLevel(currentUser.programme_level);
  const docsCacheKey = `${DOCS_CACHE_PREFIX}${currentUser.id}_${currentUser.department_id || 'cs'}_${myStrictLevel}`;

  const [documents, setDocuments] = useState<DocumentRecord[]>(() => {
    try {
      const raw = localStorage.getItem(docsCacheKey);
      return raw ? (JSON.parse(raw) as DocumentRecord[]) : [];
    } catch {
      return [];
    }
  });
  const [categories, setCategories] = useState<DocumentCategory[]>(() => {
    try {
      const raw = localStorage.getItem(CATS_CACHE_KEY);
      return raw ? (JSON.parse(raw) as DocumentCategory[]) : [];
    } catch {
      return [];
    }
  });
  const [loading, setLoading] = useState(documents.length === 0);
  const [search, setSearch] = useState('');
  const [formatFilter, setFormatFilter] = useState<FormatFilter>('all');
  const [categoryFilter, setCategoryFilter] = useState<string>('all');
  const [downloadingId, setDownloadingId] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  // Admin upload / edit modal
  const [uploadOpen, setUploadOpen] = useState(false);
  const [editingDoc, setEditingDoc] = useState<DocumentRecord | null>(null);
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [categoryId, setCategoryId] = useState('');
  const [isPinned, setIsPinned] = useState(false);
  const [isPublished, setIsPublished] = useState(true);
  const [targetDeptId, setTargetDeptId] = useState<string>(
    currentUser.department_id && currentUser.department_id !== 'default-cs' ? currentUser.department_id : 'all'
  );
  const [targetLevel, setTargetLevel] = useState<string>(myStrictLevel);
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [uploading, setUploading] = useState(false);
  const [previewDoc, setPreviewDoc] = useState<{ doc: DocumentRecord; url: string } | null>(null);
  const [openingPreviewId, setOpeningPreviewId] = useState<string | null>(null);
  const [latestApk, setLatestApk] = useState<(AppReleaseRecord & { public_url: string }) | null>(() => {
    try {
      const raw = localStorage.getItem(APK_CACHE_KEY);
      return raw ? (JSON.parse(raw) as AppReleaseRecord & { public_url: string }) : null;
    } catch {
      return null;
    }
  });

  const isAdmin = globalRole === 'super_admin' || globalRole === 'admin';

  const loadDocuments = useCallback(async () => {
    setErrorMsg(null);
    try {
      const [{ data: docs, error: docErr }, { data: cats }, apkRes] = await Promise.all([
        supabase
          .from('documents')
          .select(
            `*,
             category:document_categories(*),
             uploader:profiles!documents_uploaded_by_fkey(id, full_name, admission_number)`
          )
          .order('is_pinned', { ascending: false })
          .order('created_at', { ascending: false }),
        supabase.from('document_categories').select('*').order('name'),
        getLatestAppRelease(),
      ]);

      if (docErr) throw docErr;
      const loadedDocs = (docs || []) as DocumentRecord[];
      const loadedCats = (cats || []) as DocumentCategory[];
      setDocuments(loadedDocs);
      setCategories(loadedCats);
      setLatestApk(apkRes);

      try {
        localStorage.setItem(docsCacheKey, JSON.stringify(loadedDocs));
        localStorage.setItem(CATS_CACHE_KEY, JSON.stringify(loadedCats));
        if (apkRes) localStorage.setItem(APK_CACHE_KEY, JSON.stringify(apkRes));
      } catch {
        // Ignore storage errors
      }

      // Pre-warm signed URLs in one batch so document downloads open instantaneously
      const pathsToWarm = loadedDocs.filter((d) => d.is_published).map((d) => d.storage_path);
      if (pathsToWarm.length > 0) {
        void batchSignStorageUrls('documents', pathsToWarm, 3600);
      }
    } catch (err) {
      if (navigator.onLine) {
        setErrorMsg(extractSupabaseErrorMessage(err, 'Unable to load department documents.'));
      }
    } finally {
      setLoading(false);
    }
  }, [docsCacheKey]);

  useEffect(() => {
    void loadDocuments();
    const channel = supabase
      .channel('department-documents-live')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'documents' }, () => {
        void loadDocuments();
      })
      .subscribe();
    return () => {
      void supabase.removeChannel(channel);
    };
  }, [loadDocuments]);

  const handleOpenOrDownload = async (doc: DocumentRecord) => {
    if (!isOnline) {
      setErrorMsg('Connect to the internet to download department documents.');
      return;
    }
    setErrorMsg(null);

    // Instant cached download path (0 ms network wait)
    const cachedUrl = getCachedSignedUrl('documents', doc.storage_path);
    if (cachedUrl) {
      triggerFastDownloadLink(cachedUrl, doc.original_file_name);
      setDocuments((prev) =>
        prev.map((d) => (d.id === doc.id ? { ...d, download_count: d.download_count + 1 } : d))
      );
      void supabase.rpc('increment_document_download', { p_doc_id: doc.id });
      return;
    }

    setDownloadingId(doc.id);
    try {
      const signedUrl = await signSingleStorageUrl('documents', doc.storage_path, 3600);
      if (!signedUrl) {
        throw new Error('Could not generate secure download URL.');
      }

      triggerFastDownloadLink(signedUrl, doc.original_file_name);
      setDocuments((prev) =>
        prev.map((d) => (d.id === doc.id ? { ...d, download_count: d.download_count + 1 } : d))
      );
      void supabase.rpc('increment_document_download', { p_doc_id: doc.id });
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Download failed.');
    } finally {
      setDownloadingId(null);
    }
  };

  const handlePreviewDocument = async (doc: DocumentRecord) => {
    if (!isOnline) {
      setErrorMsg('Connect to the internet to preview department documents.');
      return;
    }
    setErrorMsg(null);
    const cachedUrl = getCachedSignedUrl('documents', doc.storage_path);
    if (cachedUrl) {
      setPreviewDoc({ doc, url: cachedUrl });
      return;
    }
    setOpeningPreviewId(doc.id);
    try {
      const signedUrl = await signSingleStorageUrl('documents', doc.storage_path, 3600);
      if (!signedUrl) throw new Error('Could not open document preview.');
      setPreviewDoc({ doc, url: signedUrl });
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to preview document.');
    } finally {
      setOpeningPreviewId(null);
    }
  };

  const openUploadModal = (docToEdit?: DocumentRecord) => {
    const defaultDept =
      currentUser.department_id && currentUser.department_id !== 'default-cs'
        ? currentUser.department_id
        : departments.find((d) => d.name === (currentUser.department || 'Computer Science'))?.id ||
          departments[0]?.id ||
          'all';
    if (docToEdit) {
      setEditingDoc(docToEdit);
      setTitle(docToEdit.title);
      setDescription(docToEdit.description);
      setCategoryId(docToEdit.category_id || '');
      setIsPinned(docToEdit.is_pinned);
      setIsPublished(docToEdit.is_published);
      setTargetDeptId(docToEdit.department_id || (isSuperAdmin ? 'all' : defaultDept));
      setTargetLevel(
        isSuperAdmin && docToEdit.programme_level === 'All'
          ? 'All'
          : normalizeStrictProgrammeLevel(docToEdit.programme_level || myStrictLevel)
      );
      setSelectedFile(null);
    } else {
      setEditingDoc(null);
      setTitle('');
      setDescription('');
      setCategoryId(categories[0]?.id || '');
      setIsPinned(false);
      setIsPublished(true);
      setTargetDeptId(defaultDept);
      setTargetLevel(myStrictLevel);
      setSelectedFile(null);
    }
    setUploadOpen(true);
  };

  const handleSubmitDocument = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isAdmin) return;
    setErrorMsg(null);

    const titleErr = validateDocumentTitle(title);
    if (titleErr) {
      setErrorMsg(titleErr);
      return;
    }

    if (!editingDoc && !selectedFile) {
      setErrorMsg('Please choose a document file to upload.');
      return;
    }
    if (selectedFile && !isAllowedDocumentFile(selectedFile)) {
      setErrorMsg('Unsupported file type or size over 100 MB. Allowed: PDF, DOC/DOCX, PPT/PPTX, XLS/XLSX, PNG/JPG.');
      return;
    }

    const effectiveDeptId = isSuperAdmin
      ? targetDeptId !== 'all' && targetDeptId !== 'default-cs'
        ? targetDeptId
        : null
      : currentUser.department_id && currentUser.department_id !== 'default-cs'
        ? currentUser.department_id
        : null;
    const effectiveLevel = isSuperAdmin ? targetLevel : myStrictLevel;

    setUploading(true);
    try {
      if (editingDoc) {
        const updatePayload: Record<string, unknown> = {
          title: title.trim(),
          description: description.trim(),
          category_id: categoryId || null,
          is_pinned: isPinned,
          is_published: isPublished,
          department_id: effectiveDeptId,
          programme_level: effectiveLevel,
        };
        let upRes = await supabase.from('documents').update(updatePayload).eq('id', editingDoc.id);
        if (upRes.error && /department_id|programme_level/i.test(upRes.error.message)) {
          const { department_id: _d, programme_level: _p, ...legacyUpdate } = updatePayload;
          upRes = await supabase.from('documents').update(legacyUpdate).eq('id', editingDoc.id);
        }
        if (upRes.error) throw upRes.error;
      } else if (selectedFile) {
        const uploadFile = await compressImageForFastUpload(selectedFile);
        const safeExt = uploadFile.name.split('.').pop() || 'pdf';
        const storagePath = `dept/${Date.now()}-${crypto.randomUUID().slice(0, 8)}.${safeExt}`;

        const { error: uploadErr } = await supabase.storage
          .from('documents')
          .upload(storagePath, uploadFile, {
            contentType: uploadFile.type || 'application/octet-stream',
            cacheControl: '3600',
          });
        if (uploadErr) throw uploadErr;

        const insertPayload: Record<string, unknown> = {
          title: title.trim() || selectedFile.name,
          description: description.trim(),
          category_id: categoryId || null,
          storage_path: storagePath,
          original_file_name: uploadFile.name,
          mime_type: uploadFile.type || null,
          file_size_bytes: uploadFile.size,
          uploaded_by: currentUser.id,
          is_pinned: isPinned,
          is_published: isPublished,
          department_id: effectiveDeptId,
          programme_level: effectiveLevel,
        };

        let insRes = await supabase.from('documents').insert(insertPayload).select('id').single();
        if (insRes.error && /department_id|programme_level/i.test(insRes.error.message)) {
          const { department_id: _d, programme_level: _l, ...legacyIns } = insertPayload;
          insRes = await supabase.from('documents').insert(legacyIns).select('id').single();
        }
        if (insRes.error) throw insRes.error;
        const inserted = insRes.data;

        // Pre-cache signed URL right away
        void signSingleStorageUrl('documents', storagePath, 3600);

        await supabase.from('audit_logs').insert({
          actor_id: currentUser.id,
          action: 'document_uploaded',
          target_type: 'document',
          target_id: inserted?.id || null,
          details: { title: title.trim(), file: selectedFile.name, level: effectiveLevel },
        });

        if (isPublished) {
          let pushQuery = supabase
            .from('profiles')
            .select('id')
            .eq('account_status', 'active');
          if (effectiveDeptId) {
            pushQuery = pushQuery.eq('department_id', effectiveDeptId);
          } else if (!isSuperAdmin && currentUser.department) {
            pushQuery = pushQuery.eq('department', currentUser.department);
          }
          if (effectiveLevel !== 'All') {
            pushQuery = pushQuery.eq('programme_level', effectiveLevel);
          }
          const { data: activeUsers } = await pushQuery;
          const ids = (activeUsers || []).map((u) => u.id).filter((id) => id !== currentUser.id);
          if (ids.length > 0) {
            void triggerRemotePush({
              recipientIds: ids,
              title: 'New Department Document',
              body: title.trim() || selectedFile.name,
              url: '/?tab=documents',
              notificationType: 'document',
            });
          }
        }
      }

      setUploadOpen(false);
      await loadDocuments();
    } catch (err) {
      setErrorMsg(extractSupabaseErrorMessage(err, 'Unable to save document.'));
    } finally {
      setUploading(false);
    }
  };

  const handleTogglePin = async (doc: DocumentRecord) => {
    if (!isAdmin) return;
    const { error } = await supabase.from('documents').update({ is_pinned: !doc.is_pinned }).eq('id', doc.id);
    if (error) {
      setErrorMsg(error.message);
      return;
    }
    await loadDocuments();
  };

  const handleTogglePublish = async (doc: DocumentRecord) => {
    if (!isAdmin) return;
    const { error } = await supabase.from('documents').update({ is_published: !doc.is_published }).eq('id', doc.id);
    if (error) {
      setErrorMsg(error.message);
      return;
    }
    await loadDocuments();
  };

  const handleDeleteDocument = async (doc: DocumentRecord) => {
    if (!isAdmin) return;
    await supabase.storage.from('documents').remove([doc.storage_path]);
    const { error } = await supabase.from('documents').delete().eq('id', doc.id);
    if (error) {
      setErrorMsg(error.message);
      return;
    }
    await supabase.from('audit_logs').insert({
      actor_id: currentUser.id,
      action: 'document_deleted',
      target_type: 'document',
      target_id: doc.id,
      details: { title: doc.title },
    });
    await loadDocuments();
  };

  const filteredDocs = useMemo(() => {
    const q = search.trim().toLowerCase();
    return documents.filter((d) => {
      if (!isAdmin && !d.is_published) return false;
      if (!isEntityVisibleToUser(currentUser, globalRole, d, { allowNullDeptBroadcast: true })) {
        return false;
      }
      if (categoryFilter !== 'all' && d.category_id !== categoryFilter) return false;

      const ext = (d.original_file_name.split('.').pop() || '').toLowerCase();
      if (formatFilter === 'pdf' && ext !== 'pdf') return false;
      if (formatFilter === 'doc' && !['doc', 'docx'].includes(ext)) return false;
      if (formatFilter === 'ppt' && !['ppt', 'pptx'].includes(ext)) return false;
      if (formatFilter === 'xls' && !['xls', 'xlsx'].includes(ext)) return false;
      if (formatFilter === 'image' && !['png', 'jpg', 'jpeg'].includes(ext)) return false;

      if (!q) return true;
      return (
        d.title.toLowerCase().includes(q) ||
        d.description.toLowerCase().includes(q) ||
        d.original_file_name.toLowerCase().includes(q)
      );
    });
  }, [documents, isAdmin, currentUser, globalRole, categoryFilter, formatFilter, search]);

  const pinnedDocs = useMemo(() => filteredDocs.filter((d) => d.is_pinned), [filteredDocs]);
  const regularDocs = useMemo(() => filteredDocs.filter((d) => !d.is_pinned), [filteredDocs]);

  const getFormatBadge = (fileName: string) => {
    const ext = (fileName.split('.').pop() || 'FILE').toUpperCase();
    if (ext === 'PDF') return { label: 'PDF', bg: 'bg-red-600 text-white', Icon: FileText };
    if (ext === 'DOC' || ext === 'DOCX') return { label: 'DOC', bg: 'bg-[#007A33] text-white', Icon: FileText };
    if (ext === 'PPT' || ext === 'PPTX') return { label: 'PPT', bg: 'bg-amber-600 text-white', Icon: FileText };
    if (ext === 'XLS' || ext === 'XLSX') return { label: 'XLS', bg: 'bg-[#087A45] text-white', Icon: FileSpreadsheet };
    return { label: ext.slice(0, 4), bg: 'bg-slate-700 text-white', Icon: ImageIcon };
  };

  return (
    <div className="h-full overflow-y-auto scroll-smooth-touch bg-[#F4F8F5] dark:bg-[#0B141A] p-4 sm:p-6">
      <div className="max-w-4xl mx-auto space-y-5">
        {/* Header */}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="font-display text-lg font-extrabold text-[#007A33] dark:text-[#E9EDEF]">
              {currentUser.department || 'Department'} Documents ({currentUser.programme_level || 'ND 2'})
            </h2>
            <p className="text-xs text-slate-500 dark:text-[#8696A0]">
              Official handouts, syllabus, past questions &amp; lecture notices
            </p>
          </div>
          {isAdmin && (
            <button
              type="button"
              onClick={() => openUploadModal()}
              className="min-h-[42px] px-4 rounded-xl bg-[#087A45] hover:bg-[#066337] text-white text-xs font-semibold inline-flex items-center gap-2 cursor-pointer"
            >
              <Upload className="w-4 h-4" /> Upload Document
            </button>
          )}
        </div>

        {/* Search & Filters */}
        <div className="rounded-2xl bg-white dark:bg-[#111B21] border border-slate-200 dark:border-[#222D34] p-4 space-y-3">
          <div className="flex flex-col sm:flex-row gap-2.5">
            <div className="relative flex-1">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search documents by title, course code, or filename..."
                className="w-full min-h-[42px] pl-9 pr-3 rounded-xl bg-[#F4F6F8] dark:bg-slate-800 text-sm text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-[#087A45]"
              />
            </div>
            <select
              value={categoryFilter}
              onChange={(e) => setCategoryFilter(e.target.value)}
              className="w-full sm:w-auto min-w-0 max-w-full min-h-[42px] px-3 rounded-xl bg-[#F4F6F8] dark:bg-slate-800 text-xs font-medium text-slate-800 dark:text-slate-200"
            >
              <option value="all">All Categories</option>
              {categories.map((cat) => (
                <option key={cat.id} value={cat.id}>
                  {cat.name}
                </option>
              ))}
            </select>
          </div>

          <div className="flex flex-wrap gap-1.5">
            {(
              [
                ['all', 'All'],
                ['pdf', 'PDF'],
                ['doc', 'DOC'],
                ['ppt', 'PPT'],
                ['xls', 'XLS'],
                ['image', 'Images'],
              ] as const
            ).map(([key, label]) => (
              <button
                key={key}
                type="button"
                onClick={() => setFormatFilter(key)}
                className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors cursor-pointer ${
                  formatFilter === key
                    ? 'bg-[#0B2348] text-white'
                    : 'bg-[#F4F6F8] dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-700'
                }`}
              >
                {label}
              </button>
            ))}
          </div>
        </div>

        {latestApk && (
          <div className="rounded-2xl bg-[#007A33] text-white p-4 flex flex-wrap items-center justify-between gap-3 shadow-sm">
            <div className="min-w-0 flex-1">
              <p className="text-xs font-semibold text-[#FACC15]">Official Android App (APK)</p>
              <p className="text-sm font-bold truncate mt-0.5">
                ZACAST STUDENT CONNECT v{latestApk.version_name}
              </p>
              <p className="text-[11px] text-white/80 truncate">
                {latestApk.file_name} · {formatFileSize(latestApk.file_size_bytes)}
                {latestApk.release_notes ? ` · ${latestApk.release_notes}` : ''}
              </p>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={() => {
                  triggerFastDownloadLink(latestApk.public_url, latestApk.file_name);
                  void supabase.rpc('increment_apk_download', { p_release_id: latestApk.id });
                }}
                className="min-h-[38px] px-3.5 rounded-xl bg-[#EAB308] hover:bg-[#CA8A04] text-[#052E16] text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
              >
                <Download className="w-3.5 h-3.5" /> Download APK
              </button>
              <button
                type="button"
                onClick={async () => {
                  if (navigator.share) {
                    try {
                      await navigator.share({
                        title: `ZACAST STUDENT CONNECT v${latestApk.version_name} APK`,
                        text: `Download ZACAST STUDENT CONNECT Android App (v${latestApk.version_name}):`,
                        url: latestApk.public_url,
                      });
                      return;
                    } catch {
                      // fallback copy
                    }
                  }
                  await navigator.clipboard?.writeText(latestApk.public_url);
                  setErrorMsg('APK download link copied so you can share it!');
                }}
                className="min-h-[38px] px-3 rounded-xl bg-white/15 hover:bg-white/25 text-white text-xs font-semibold cursor-pointer"
              >
                Share
              </button>
            </div>
          </div>
        )}

        {errorMsg && (
          <div className="rounded-xl bg-red-50 dark:bg-red-950/50 border border-red-200 dark:border-red-900 px-4 py-3 text-xs text-red-700 dark:text-red-300 flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 min-w-0">
              <AlertCircle className="w-4 h-4 shrink-0" />
              <span className="break-words">{errorMsg}</span>
            </div>
            <button type="button" onClick={() => setErrorMsg(null)} className="cursor-pointer shrink-0">
              <X className="w-4 h-4" />
            </button>
          </div>
        )}

        {/* Pinned Documents */}
        {pinnedDocs.length > 0 && (
          <div className="space-y-2.5">
            <h3 className="text-xs font-bold text-[#0B2348] dark:text-slate-300 flex items-center gap-1.5">
              <Pin className="w-3.5 h-3.5 text-[#087A45]" /> Pinned Important Documents
            </h3>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              {pinnedDocs.map((doc) => {
                const badge = getFormatBadge(doc.original_file_name);
                return (
                  <motion.div
                    key={doc.id}
                    initial={{ opacity: 0, y: 8 }}
                    animate={{ opacity: 1, y: 0 }}
                    transition={{ duration: 0.2 }}
                    className="rounded-2xl bg-white dark:bg-slate-900 border border-[#087A45]/30 p-4 flex items-start gap-3 hover:shadow-sm transition-shadow"
                  >
                    <div className={`w-11 h-12 rounded-xl ${badge.bg} flex items-center justify-center text-xs font-bold shrink-0`}>
                      {badge.label}
                    </div>
                    <div className="flex-1 min-w-0">
                      <p className="text-sm font-bold text-[#0B2348] dark:text-white truncate">{doc.title}</p>
                      <p className="text-xs text-slate-500 mt-0.5">
                        {formatFileSize(doc.file_size_bytes)} · {formatTimeShort(doc.created_at)}
                        {!doc.is_published && ' · Unpublished'}
                      </p>
                      {doc.description && (
                        <p className="text-xs text-slate-600 dark:text-slate-400 mt-1 line-clamp-2">
                          {doc.description}
                        </p>
                      )}
                    </div>
                    <div className="flex items-center gap-1 shrink-0">
                      <button
                        type="button"
                        disabled={openingPreviewId === doc.id}
                        onClick={() => void handlePreviewDocument(doc)}
                        aria-label={`View ${doc.title}`}
                        title="View document"
                        className="p-2.5 rounded-xl bg-slate-100 dark:bg-slate-800 text-[#007A33] dark:text-emerald-300 hover:bg-slate-200 cursor-pointer"
                      >
                        <Eye className="w-4 h-4" />
                      </button>
                      <button
                        type="button"
                        disabled={downloadingId === doc.id}
                        onClick={() => void handleOpenOrDownload(doc)}
                        aria-label={`Download ${doc.title}`}
                        title="Download"
                        className="p-2.5 rounded-xl bg-[#E6F4EC] text-[#087A45] hover:bg-[#d1ebd9] cursor-pointer"
                      >
                        <Download className={`w-4 h-4 ${downloadingId === doc.id ? 'animate-bounce' : ''}`} />
                      </button>
                      {isAdmin && (
                        <button
                          type="button"
                          onClick={() => void handleTogglePin(doc)}
                          aria-label="Unpin document"
                          className="p-2 rounded-xl text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                        >
                          <PinOff className="w-4 h-4" />
                        </button>
                      )}
                    </div>
                  </motion.div>
                );
              })}
            </div>
          </div>
        )}

        {/* All Documents List */}
        <div className="rounded-2xl bg-white dark:bg-[#111B21] border border-slate-200 dark:border-[#222D34] overflow-hidden">
          {loading ? (
            <div className="p-8 text-center text-xs text-slate-500">Loading documents...</div>
          ) : regularDocs.length === 0 && pinnedDocs.length === 0 ? (
            <div className="p-10 text-center">
              <FileText className="w-10 h-10 text-slate-300 mx-auto mb-2" />
              <p className="text-sm font-semibold text-slate-700 dark:text-slate-300">No documents found</p>
              <p className="text-xs text-slate-500 mt-1">
                {isAdmin
                  ? 'Upload the first ND 2 lecture note, syllabus, or notice using Upload Document.'
                  : 'Published department documents will appear here immediately.'}
              </p>
            </div>
          ) : (
            <div className="divide-y divide-slate-100 dark:divide-slate-800">
              {regularDocs.map((doc) => {
                const badge = getFormatBadge(doc.original_file_name);
                return (
                  <div key={doc.id} className="p-4 flex flex-wrap sm:flex-nowrap items-center justify-between gap-3 hover:bg-slate-50 dark:hover:bg-slate-800/50">
                    <div className="flex items-center gap-3 min-w-0 flex-1">
                      <div className={`w-11 h-12 rounded-xl ${badge.bg} flex items-center justify-center text-xs font-bold shrink-0`}>
                        {badge.label}
                      </div>
                      <div className="flex-1 min-w-0">
                        <div className="flex items-center gap-2">
                          <p className="text-sm font-bold text-[#0B2348] dark:text-white truncate">{doc.title}</p>
                          {!doc.is_published && (
                            <span className="text-[11px] font-semibold text-amber-600 shrink-0">Draft</span>
                          )}
                        </div>
                        {doc.description && (
                          <p className="text-xs text-slate-600 dark:text-slate-400 truncate mt-0.5">
                            {doc.description}
                          </p>
                        )}
                        <p className="text-[11px] text-slate-500 mt-1 tabular-nums break-words">
                          {doc.category?.name || 'General'} · {formatFileSize(doc.file_size_bytes)} ·{' '}
                          {formatTimeShort(doc.created_at)} · {doc.uploader?.full_name || 'Admin'} ·{' '}
                          {doc.download_count} downloads
                        </p>
                      </div>
                    </div>

                    <div className="w-full sm:w-auto flex flex-wrap items-center justify-end gap-1.5 shrink-0 sm:ml-auto">
                      <button
                        type="button"
                        disabled={openingPreviewId === doc.id}
                        onClick={() => void handlePreviewDocument(doc)}
                        aria-label={`View ${doc.title}`}
                        className="min-w-[40px] min-h-[40px] px-3 rounded-xl bg-[#007A33] hover:bg-[#006128] text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                      >
                        <Eye className="w-4 h-4" />
                        <span>{openingPreviewId === doc.id ? 'Loading...' : 'View'}</span>
                      </button>

                      <button
                        type="button"
                        disabled={downloadingId === doc.id}
                        onClick={() => void handleOpenOrDownload(doc)}
                        aria-label={`Download ${doc.title}`}
                        className="min-w-[40px] min-h-[40px] px-3 rounded-xl bg-[#E6F4EC] dark:bg-emerald-950/50 text-[#087A45] dark:text-emerald-400 hover:bg-[#d1ebd9] text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                      >
                        <Download className="w-4 h-4" />
                        <span className="hidden sm:inline">
                          {downloadingId === doc.id ? 'Opening...' : 'Download'}
                        </span>
                      </button>

                      {isAdmin && (
                        <>
                          <button
                            type="button"
                            onClick={() => void handleTogglePin(doc)}
                            title="Pin document"
                            className="p-2 rounded-lg text-slate-500 hover:bg-slate-200 dark:hover:bg-slate-700 cursor-pointer"
                          >
                            <Pin className="w-4 h-4" />
                          </button>
                          <button
                            type="button"
                            onClick={() => void handleTogglePublish(doc)}
                            title={doc.is_published ? 'Unpublish' : 'Publish'}
                            className="p-2 rounded-lg text-slate-500 hover:bg-slate-200 dark:hover:bg-slate-700 cursor-pointer"
                          >
                            {doc.is_published ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                          </button>
                          <button
                            type="button"
                            onClick={() => openUploadModal(doc)}
                            title="Edit metadata"
                            className="p-2 rounded-lg text-slate-500 hover:bg-slate-200 dark:hover:bg-slate-700 cursor-pointer"
                          >
                            <Edit3 className="w-4 h-4" />
                          </button>
                          <button
                            type="button"
                            onClick={() => void handleDeleteDocument(doc)}
                            title="Delete document"
                            className="p-2 rounded-lg text-red-600 hover:bg-red-50 dark:hover:bg-red-950/40 cursor-pointer"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        </>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>

      {/* Admin Upload / Edit Document Modal */}
      <AnimatePresence>
        {uploadOpen && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.16 }}
            className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-4 backdrop-blur-xs"
          >
            <motion.form
              initial={{ opacity: 0, scale: 0.96, y: 10 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.96, y: 10 }}
              transition={{ duration: 0.2, ease: [0.16, 1, 0.3, 1] }}
              onSubmit={handleSubmitDocument}
              className="w-full max-w-md rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5 sm:p-6 shadow-xl space-y-4 max-h-[90vh] overflow-y-auto overflow-x-hidden scroll-smooth-touch"
            >
              <div className="flex items-center justify-between gap-2 min-w-0">
                <h3 className="text-base font-bold text-[#0B2348] dark:text-white truncate">
                  {editingDoc ? 'Edit Document' : 'Upload Department Document'}
                </h3>
                <button type="button" onClick={() => setUploadOpen(false)} className="cursor-pointer shrink-0 p-1">
                  <X className="w-4 h-4" />
                </button>
              </div>

              {!editingDoc && (
                <label className="w-full min-w-0 overflow-hidden flex flex-col items-center justify-center border-2 border-dashed border-slate-300 dark:border-slate-700 rounded-2xl p-5 cursor-pointer hover:bg-slate-50 dark:hover:bg-slate-800/50 text-center transition-colors">
                  <Plus className="w-7 h-7 text-[#087A45] mb-1.5 shrink-0" />
                  <span className="w-full max-w-full text-xs font-semibold text-[#0B2348] dark:text-white break-all [overflow-wrap:anywhere] line-clamp-3 px-1">
                    {selectedFile ? `${selectedFile.name} (${formatFileSize(selectedFile.size)})` : 'Select PDF, Word, PowerPoint, Excel, or Image'}
                  </span>
                  <input
                    type="file"
                    accept={getAllowedDocumentExtensions().join(',')}
                    className="hidden"
                    onChange={(e) => {
                      const f = e.target.files?.[0] || null;
                      setSelectedFile(f);
                      if (f && !title) setTitle(f.name.replace(/\.[^.]+$/, ''));
                    }}
                  />
                </label>
              )}

              <div>
                <label className="block text-xs font-semibold mb-1">Document Title *</label>
                <input
                  type="text"
                  required
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  placeholder="e.g. Lecture Notes / Assignment 1"
                  className="w-full min-h-[42px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-sm"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold mb-1">Description</label>
                <textarea
                  rows={2}
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  placeholder="Brief details for ND 2 students..."
                  className="w-full p-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-sm"
                />
              </div>

              {isSuperAdmin && (
                <div>
                  <label className="block text-xs font-semibold mb-1">Target Department</label>
                  <select
                    value={targetDeptId}
                    onChange={(e) => setTargetDeptId(e.target.value)}
                    className="w-full min-h-[42px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-sm"
                  >
                    <option value="all">All Departments (College-wide)</option>
                    {departments.map((dept) => (
                      <option key={dept.id} value={dept.id}>
                        {dept.name} ({dept.code})
                      </option>
                    ))}
                  </select>
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold mb-1">Category</label>
                  <select
                    value={categoryId}
                    onChange={(e) => setCategoryId(e.target.value)}
                    className="w-full min-h-[42px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-sm"
                  >
                    <option value="">General</option>
                    {categories.map((cat) => (
                      <option key={cat.id} value={cat.id}>
                        {cat.name}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-semibold mb-1">Target Level</label>
                  {isSuperAdmin ? (
                    <select
                      value={targetLevel}
                      onChange={(e) => setTargetLevel(e.target.value)}
                      className="w-full min-h-[42px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-sm"
                    >
                      <option value="ND 1">ND 1 Only</option>
                      <option value="ND 2">ND 2 Only</option>
                      <option value="All">All Levels (ND 1 &amp; ND 2)</option>
                    </select>
                  ) : (
                    <div className="w-full min-h-[42px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-100 dark:bg-slate-800 text-xs font-semibold text-slate-600 dark:text-slate-300 flex items-center">
                      {currentUser.department || 'Department'} · {myStrictLevel} Only
                    </div>
                  )}
                </div>
              </div>

              <div className="flex flex-col gap-2 text-xs">
                <label className="flex items-center gap-2 cursor-pointer">
                  <input type="checkbox" checked={isPinned} onChange={(e) => setIsPinned(e.target.checked)} />
                  Pin as important document
                </label>
                <label className="flex items-center gap-2 cursor-pointer">
                  <input type="checkbox" checked={isPublished} onChange={(e) => setIsPublished(e.target.checked)} />
                  Publish immediately to active students
                </label>
              </div>

              <button
                type="submit"
                disabled={uploading}
                className="w-full min-h-[44px] rounded-xl bg-[#087A45] text-white text-sm font-semibold cursor-pointer active:scale-[0.99] transition-transform"
              >
                {uploading ? 'Uploading...' : editingDoc ? 'Save Changes' : 'Publish Document'}
              </button>
            </motion.form>
          </motion.div>
        )}
      </AnimatePresence>

      {/* In-App Document Preview Viewer Modal */}
      <AnimatePresence>
        {previewDoc && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.16 }}
            className="fixed inset-0 z-50 bg-black/85 flex flex-col backdrop-blur-xs"
          >
            <div className="h-14 px-3 sm:px-5 bg-[#007A33] text-white flex items-center justify-between gap-3 shrink-0">
              <div className="min-w-0 flex-1">
                <p className="text-sm font-bold truncate">{previewDoc.doc.title}</p>
                <p className="text-[11px] text-emerald-100 truncate">
                  {previewDoc.doc.original_file_name} · {formatFileSize(previewDoc.doc.file_size_bytes)}
                </p>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <a
                  href={previewDoc.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="min-h-[34px] px-3 rounded-lg bg-white/15 hover:bg-white/25 text-xs font-semibold inline-flex items-center gap-1"
                >
                  <ExternalLink className="w-3.5 h-3.5" /> Open
                </a>
                <button
                  type="button"
                  onClick={() => void handleOpenOrDownload(previewDoc.doc)}
                  className="min-h-[34px] px-3 rounded-lg bg-[#EAB308] text-[#052E16] text-xs font-bold inline-flex items-center gap-1 cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5" /> Download
                </button>
                <button
                  type="button"
                  onClick={() => setPreviewDoc(null)}
                  aria-label="Close document preview"
                  className="p-1.5 rounded-lg hover:bg-white/15 cursor-pointer"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>
            </div>

            <div className="flex-1 min-h-0 bg-slate-900 flex items-center justify-center overflow-hidden p-2 sm:p-4">
              {(() => {
                const ext = (previewDoc.doc.original_file_name.split('.').pop() || '').toLowerCase();
                const isImg = ['png', 'jpg', 'jpeg', 'webp', 'gif'].includes(ext);
                const isPdf = ext === 'pdf';
                const isOffice = ['doc', 'docx', 'ppt', 'pptx', 'xls', 'xlsx'].includes(ext);

                if (isImg) {
                  return (
                    <img
                      src={previewDoc.url}
                      alt={previewDoc.doc.title}
                      className="max-w-full max-h-full object-contain rounded-xl shadow-2xl"
                    />
                  );
                }

                if (isPdf) {
                  return (
                    <iframe
                      src={previewDoc.url}
                      title={previewDoc.doc.title}
                      className="w-full h-full rounded-xl bg-white"
                    />
                  );
                }

                if (isOffice) {
                  const officeViewerUrl = `https://view.officeapps.live.com/op/embed.aspx?src=${encodeURIComponent(
                    previewDoc.url
                  )}`;
                  return (
                    <iframe
                      src={officeViewerUrl}
                      title={previewDoc.doc.title}
                      className="w-full h-full rounded-xl bg-white"
                    />
                  );
                }

                return (
                  <div className="max-w-sm rounded-2xl bg-slate-800 p-6 text-center text-white space-y-3">
                    <FileText className="w-10 h-10 text-emerald-400 mx-auto" />
                    <p className="text-sm font-bold">{previewDoc.doc.original_file_name}</p>
                    <p className="text-xs text-slate-300">
                      This file type opens best by downloading to your device.
                    </p>
                    <button
                      type="button"
                      onClick={() => void handleOpenOrDownload(previewDoc.doc)}
                      className="min-h-[40px] px-4 rounded-xl bg-[#00843D] text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
                    >
                      <Download className="w-4 h-4" /> Download File
                    </button>
                  </div>
                );
              })()}
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
};
