'use client';

import { useEffect, useState } from 'react';
import { getBlob } from './db';

/**
 * Loads a Blob lazily from IndexedDB and safely revokes its ObjectURL on unmount or blobId change
 * so Android Chrome releases image memory promptly.
 */
export function useBlobUrl(blobId: string | null | undefined): string | null {
  const [url, setUrl] = useState<string | null>(null);

  useEffect(() => {
    if (!blobId) {
      void Promise.resolve().then(() => setUrl(null));
      return;
    }
    let cancelled = false;
    let objectUrl: string | null = null;

    getBlob(blobId)
      .then((blob) => {
        if (cancelled || !blob) {
          if (!cancelled) setUrl(null);
          return;
        }
        objectUrl = URL.createObjectURL(blob);
        setUrl(objectUrl);
      })
      .catch(() => {
        if (!cancelled) setUrl(null);
      });

    return () => {
      cancelled = true;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [blobId]);

  return url;
}
