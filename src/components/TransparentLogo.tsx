import React, { useEffect, useState } from 'react';
import { makeLogoTransparentDataUrl } from '../lib/logoTransparency';
import { getDefaultZacastLogoUrl } from '../lib/supabase';

interface TransparentLogoProps {
  src: string;
  alt: string;
  className?: string;
  fallbackSrc?: string;
  ariaHidden?: boolean;
}

export const TransparentLogo: React.FC<TransparentLogoProps> = ({
  src,
  alt,
  className = 'w-full h-full object-contain',
  fallbackSrc,
  ariaHidden,
}) => {
  const [resolvedSrc, setResolvedSrc] = useState(src);

  useEffect(() => {
    let active = true;
    setResolvedSrc(src);
    void makeLogoTransparentDataUrl(src).then((out) => {
      if (active && out) {
        setResolvedSrc(out);
      }
    });
    return () => {
      active = false;
    };
  }, [src]);

  return (
    <img
      src={resolvedSrc}
      alt={alt}
      aria-hidden={ariaHidden}
      onError={(e) => {
        if (e.currentTarget.dataset.fallbackApplied === '1') return;
        e.currentTarget.dataset.fallbackApplied = '1';
        e.currentTarget.src = fallbackSrc || getDefaultZacastLogoUrl();
      }}
      className={className}
    />
  );
};
