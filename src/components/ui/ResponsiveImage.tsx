import React from 'react';

interface ResponsiveImageProps {
  src: string;
  alt: string;
  width?: number;
  height?: number;
  sizes?: string;
  priority?: boolean;
  className?: string;
  onError?: (e: React.SyntheticEvent<HTMLImageElement>) => void;
}

const WIDTHS = [320, 480, 640, 768, 1024, 1280, 1600];

function toCloudinarySizedUrl(src: string, w: number): string {
  // Insert automatic format & quality transformation cleanly without touching authenticated URLs
  return src.replace('/image/upload/', `/image/upload/f_auto,q_auto,w_${w},c_limit/`);
}

export function ResponsiveImage({
  src,
  alt,
  width,
  height,
  sizes = '100vw',
  priority = false,
  className = '',
  onError,
}: ResponsiveImageProps) {
  const isCloudinaryPublic = Boolean(src && src.includes('res.cloudinary.com/') && src.includes('/image/upload/'));
  const isOptimizable = Boolean(src && !src.startsWith('data:') && !src.endsWith('.svg'));

  let srcSet: string | undefined;
  if (isCloudinaryPublic) {
    srcSet = WIDTHS.map(w => `${toCloudinarySizedUrl(src, w)} ${w}w`).join(', ');
  } else if (isOptimizable && typeof window !== 'undefined' && window.location.hostname.endsWith('.vercel.app')) {
    srcSet = WIDTHS.map(w => `/_vercel/image?url=${encodeURIComponent(src)}&w=${w}&q=75 ${w}w`).join(', ');
  }

  return (
    <img
      src={isCloudinaryPublic ? toCloudinarySizedUrl(src, 800) : src}
      srcSet={srcSet}
      sizes={sizes}
      alt={alt}
      width={width}
      height={height}
      loading={priority ? 'eager' : 'lazy'}
      fetchPriority={priority ? 'high' : 'auto'}
      decoding="async"
      className={className}
      onError={onError}
    />
  );
}
