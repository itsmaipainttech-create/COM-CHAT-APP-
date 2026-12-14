import React, { useEffect, useState } from 'react';

interface AvatarProps {
  src?: string | null;
  name: string;
  size?: 'xs' | 'sm' | 'md' | 'lg' | 'xl';
  isOnline?: boolean;
  showOnline?: boolean;
  hasActiveStatus?: boolean;
  statusViewed?: boolean;
  className?: string;
}

const sizeMap = {
  xs: 'w-7 h-7 text-[11px]',
  sm: 'w-9 h-9 text-xs',
  md: 'w-11 h-11 text-sm',
  lg: 'w-14 h-14 text-base',
  xl: 'w-20 h-20 text-xl',
};

export const Avatar: React.FC<AvatarProps> = ({
  src,
  name,
  size = 'md',
  isOnline = false,
  showOnline = false,
  hasActiveStatus = false,
  statusViewed = false,
  className = '',
}) => {
  const [imgError, setImgError] = useState(false);

  useEffect(() => {
    setImgError(false);
  }, [src]);

  const initials = (name || 'U')
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((p) => p[0]?.toUpperCase() || '')
    .join('');

  const showImage = Boolean(src && src.trim().length > 0 && !imgError);

  const avatarContent = showImage ? (
    <img
      src={src!}
      alt={name}
      referrerPolicy="no-referrer"
      onError={() => setImgError(true)}
      className={`${sizeMap[size]} rounded-full object-cover border border-emerald-200 dark:border-slate-700 bg-emerald-50 dark:bg-slate-800`}
    />
  ) : (
    <div
      aria-label={name}
      className={`${sizeMap[size]} rounded-full bg-[#00843D] text-white font-semibold flex items-center justify-center select-none border border-emerald-600/20`}
    >
      {initials}
    </div>
  );

  return (
    <div className={`relative inline-flex shrink-0 ${className}`}>
      {hasActiveStatus ? (
        <div className="relative inline-flex items-center justify-center p-[2.5px] rounded-full">
          <span
            aria-hidden="true"
            className={`absolute inset-0 rounded-full ${
              statusViewed
                ? 'border-2 border-slate-300 dark:border-slate-600'
                : 'zacast-status-ring-animated'
            }`}
          />
          <div className="relative rounded-full p-[1.5px] bg-white dark:bg-slate-900">
            {avatarContent}
          </div>
        </div>
      ) : (
        avatarContent
      )}

      {showOnline && isOnline && (
        <span
          title="Online"
          className="absolute bottom-0 right-0 w-3 h-3 rounded-full bg-[#087A45] ring-2 ring-white dark:ring-slate-900"
        />
      )}
    </div>
  );
};
