import React, { useEffect } from 'react';
import { Download, ExternalLink, FileText, X } from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import { formatFileSize } from '../lib/supabase';

export interface PreviewableDocument {
  title: string;
  fileName: string;
  url: string;
  mimeType?: string | null;
  fileSizeBytes?: number | null;
}

interface DocumentPreviewModalProps {
  doc: PreviewableDocument | null;
  onClose: () => void;
  onDownload?: () => void;
}

export const DocumentPreviewModal: React.FC<DocumentPreviewModalProps> = ({
  doc,
  onClose,
  onDownload,
}) => {
  useEffect(() => {
    if (!doc) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [doc, onClose]);

  return (
    <AnimatePresence>
      {doc && (
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.16 }}
          className="fixed inset-0 z-[70] bg-black/85 flex flex-col backdrop-blur-xs"
          role="dialog"
          aria-modal="true"
          aria-label={doc.title || doc.fileName}
        >
          <div className="pt-safe px-3 sm:px-5 py-2.5 min-h-[56px] bg-[#007A33] text-white flex items-center justify-between gap-2 shrink-0">
            <div className="min-w-0 flex-1">
              <p className="text-sm font-bold truncate">{doc.title || doc.fileName}</p>
              <p className="text-[11px] text-emerald-100 truncate">
                {doc.fileName}
                {typeof doc.fileSizeBytes === 'number' && doc.fileSizeBytes > 0
                  ? ` · ${formatFileSize(doc.fileSizeBytes)}`
                  : ''}
              </p>
            </div>
            <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
              <a
                href={doc.url}
                target="_blank"
                rel="noopener noreferrer"
                className="min-h-[34px] px-2.5 sm:px-3 rounded-lg bg-white/15 hover:bg-white/25 text-xs font-semibold inline-flex items-center gap-1"
              >
                <ExternalLink className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">Open</span>
              </a>
              {onDownload ? (
                <button
                  type="button"
                  onClick={onDownload}
                  className="min-h-[34px] px-2.5 sm:px-3 rounded-lg bg-[#EAB308] hover:bg-[#CA8A04] text-[#052E16] text-xs font-bold inline-flex items-center gap-1 cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span className="hidden sm:inline">Download</span>
                </button>
              ) : (
                <a
                  href={doc.url}
                  download={doc.fileName}
                  className="min-h-[34px] px-2.5 sm:px-3 rounded-lg bg-[#EAB308] hover:bg-[#CA8A04] text-[#052E16] text-xs font-bold inline-flex items-center gap-1"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span className="hidden sm:inline">Download</span>
                </a>
              )}
              <button
                type="button"
                onClick={onClose}
                aria-label="Close document preview"
                className="p-1.5 rounded-lg hover:bg-white/15 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
          </div>

          <div className="flex-1 min-h-0 bg-slate-900 flex items-center justify-center overflow-hidden p-2 sm:p-4 pb-safe">
            {(() => {
              const ext = (doc.fileName.split('.').pop() || '').toLowerCase();
              const mime = (doc.mimeType || '').toLowerCase();
              const isImg =
                mime.startsWith('image/') ||
                ['png', 'jpg', 'jpeg', 'webp', 'gif', 'svg'].includes(ext);
              const isPdf = mime === 'application/pdf' || ext === 'pdf';
              const isOffice =
                ['doc', 'docx', 'ppt', 'pptx', 'xls', 'xlsx'].includes(ext) ||
                /wordprocessingml|msword|presentationml|ms-powerpoint|spreadsheetml|ms-excel/.test(
                  mime
                );
              const isText =
                mime.startsWith('text/') ||
                ['txt', 'md', 'csv', 'json', 'log'].includes(ext);

              if (isImg) {
                return (
                  <img
                    src={doc.url}
                    alt={doc.title || doc.fileName}
                    className="max-w-full max-h-full object-contain rounded-xl shadow-2xl"
                  />
                );
              }

              if (isPdf) {
                return (
                  <iframe
                    src={doc.url}
                    title={doc.title || doc.fileName}
                    className="w-full h-full rounded-xl bg-white"
                  />
                );
              }

              if (isOffice) {
                const officeViewerUrl = `https://view.officeapps.live.com/op/embed.aspx?src=${encodeURIComponent(
                  doc.url
                )}`;
                return (
                  <iframe
                    src={officeViewerUrl}
                    title={doc.title || doc.fileName}
                    className="w-full h-full rounded-xl bg-white"
                  />
                );
              }

              if (isText) {
                return (
                  <iframe
                    src={doc.url}
                    title={doc.title || doc.fileName}
                    className="w-full h-full rounded-xl bg-white"
                  />
                );
              }

              return (
                <div className="max-w-sm rounded-2xl bg-slate-800 p-6 text-center text-white space-y-3">
                  <FileText className="w-10 h-10 text-emerald-400 mx-auto" />
                  <p className="text-sm font-bold break-all">{doc.fileName}</p>
                  <p className="text-xs text-slate-300">
                    This file format opens best using your device viewer or download.
                  </p>
                  <div className="flex items-center justify-center gap-2 pt-1">
                    {onDownload ? (
                      <button
                        type="button"
                        onClick={onDownload}
                        className="min-h-[40px] px-4 rounded-xl bg-[#00843D] hover:bg-[#006B2E] text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
                      >
                        <Download className="w-4 h-4" /> Download File
                      </button>
                    ) : (
                      <a
                        href={doc.url}
                        download={doc.fileName}
                        className="min-h-[40px] px-4 rounded-xl bg-[#00843D] hover:bg-[#006B2E] text-white text-xs font-bold inline-flex items-center gap-1.5"
                      >
                        <Download className="w-4 h-4" /> Download File
                      </a>
                    )}
                  </div>
                </div>
              );
            })()}
          </div>
        </motion.div>
      )}
    </AnimatePresence>
  );
};
