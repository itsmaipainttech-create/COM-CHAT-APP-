import React from 'react';
import { WifiOff, RefreshCw } from 'lucide-react';

interface OfflineScreenProps {
  isChecking: boolean;
  onRetry: () => void;
  onViewCached?: () => void;
  hasCachedSession?: boolean;
}

export const OfflineScreen: React.FC<OfflineScreenProps> = ({
  isChecking,
  onRetry,
  onViewCached,
  hasCachedSession = false,
}) => {
  return (
    <div
      className="fixed inset-0 z-50 flex flex-col items-center justify-center bg-[#090B0E] px-6 text-center select-none"
      role="alert"
      aria-live="assertive"
    >
      <div className="max-w-xs w-full flex flex-col items-center">
        <div className="mb-6 flex items-center justify-center">
          <WifiOff className="w-16 h-16 text-[#6B7280]" strokeWidth={1.75} aria-hidden="true" />
        </div>

        <h1 className="text-2xl font-bold text-white tracking-tight">You are offline</h1>

        <p className="mt-2.5 text-sm text-[#9CA3AF] leading-relaxed">
          Connect to the internet to browse.
        </p>

        <button
          type="button"
          onClick={onRetry}
          disabled={isChecking}
          className="mt-8 w-full min-h-[48px] rounded-full bg-[#F97316] hover:bg-[#EA580C] active:scale-[0.98] disabled:opacity-70 text-white font-semibold text-base px-8 py-3 transition-all flex items-center justify-center gap-2 cursor-pointer shadow-sm"
        >
          {isChecking ? (
            <>
              <RefreshCw className="w-4 h-4 animate-spin" />
              <span>Checking connection...</span>
            </>
          ) : (
            <span>Retry</span>
          )}
        </button>

        {hasCachedSession && onViewCached && (
          <button
            type="button"
            onClick={onViewCached}
            className="mt-4 min-h-[44px] px-4 py-2 text-xs font-medium text-[#9CA3AF] hover:text-white underline underline-offset-4 transition-colors cursor-pointer"
          >
            View cached chats &amp; queue messages offline
          </button>
        )}
      </div>
    </div>
  );
};
