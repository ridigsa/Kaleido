import { useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { apiBlob } from '../api.js';

/**
 * An event poster. Posters are behind sign-in, so an <img src> can't load
 * them directly: the image is fetched with the token and shown from a blob
 * URL. The URL from the API changes with the image, so the cache never shows
 * an old poster. Events without one show a plain tile with the initial.
 */
export default function Poster({ url, title, size = 'small' }) {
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
    return (
      <img className={`poster poster-${size}`} src={src} alt={`Poster for ${title}`} onError={() => setBrokenSrc(src)} />
    );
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
