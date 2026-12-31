import { useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { apiBlob } from '../api.js';

export const POSTER_TYPES = ['image/jpeg', 'image/png', 'image/webp'];
const POSTER_MAX_BYTES = 1024 * 1024;
export const POSTER_HINT = 'JPEG, PNG or WebP, up to 1 MB. A tall image (3 by 4) fits best.';

/** Why a chosen file can't be a poster, or null if it can. The server checks again. */
export function posterProblem(file) {
  if (!POSTER_TYPES.includes(file.type)) return 'Choose a JPEG, PNG or WebP image.';
  if (file.size > POSTER_MAX_BYTES) return 'Choose an image of 1 MB or less.';
  return null;
}

/**
 * An event poster. Posters are behind sign-in, so an <img src> can't load
 * them directly: the image is fetched with the token and shown from a blob
 * URL. The URL from the API changes with the image, so the cache never shows
 * an old poster. Events without one show a plain tile with the initial.
 * A stall's photo or logo uses it too, with its own alt text.
 */
export default function Poster({ url, title, size = 'small', alt = `Poster for ${title}` }) {
  const poster = useQuery({
    queryKey: ['poster', url],
    queryFn: () => apiBlob(url.replace(/^\/api/, '')),
    enabled: Boolean(url),
    staleTime: Infinity,
  });
  const src = useObjectUrl(poster.data);
  // The server checks the file type, not that the image decodes; a damaged
  // file shows the plain tile instead of a broken image.
  const [brokenSrc, setBrokenSrc] = useState(null);

  if (src && src !== brokenSrc) {
    return <img className={`poster poster-${size}`} src={src} alt={alt} onError={() => setBrokenSrc(src)} />;
  }
  return (
    <div className={`poster poster-${size} poster-empty`} aria-hidden="true">
      {title.trim().charAt(0).toUpperCase()}
    </div>
  );
}

function useObjectUrl(blob) {
  const [src, setSrc] = useState(null);
  useEffect(() => {
    if (!blob) return undefined;
    const objectUrl = URL.createObjectURL(blob);
    setSrc(objectUrl);
    return () => {
      URL.revokeObjectURL(objectUrl);
      setSrc(null);
    };
  }, [blob]);
  return src;
}
