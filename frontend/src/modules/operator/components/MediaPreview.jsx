import React, { useState } from 'react';
import { ExternalLink, FileText, ImageOff, X } from 'lucide-react';

function isImageUrl(url, fileName, mimeType) {
  if (mimeType && mimeType.startsWith('image/')) return true;
  const candidate = `${fileName || ''} ${url || ''}`;
  return /\.(png|jpe?g|webp|gif)(\?|$)/i.test(candidate);
}

/**
 * Renders media previews strictly from Cloudinary URLs (`https://res.cloudinary.com/...`)
 * or temporary `blob:` object URLs while a file is uploading.
 */
export function MediaPreview({
  url,
  fileName = 'media',
  mimeType,
  className = 'h-36 w-full object-cover',
}) {
  const isImage = isImageUrl(url, fileName, mimeType);
  const [failed, setFailed] = useState(false);
  const [lightboxOpen, setLightboxOpen] = useState(false);

  if (!url) return null;

  if (!isImage) {
    return (
      <div className="flex items-center justify-between gap-2 rounded-btn border border-border bg-white p-3 text-[12px]">
        <div className="flex items-center gap-2 min-w-0">
          <FileText className="h-4 w-4 text-primary shrink-0" />
          <span className="truncate font-medium text-ink">{fileName}</span>
        </div>
        {url.startsWith('http') && (
          <a href={url} target="_blank" rel="noreferrer" className="text-primary hover:underline shrink-0">
            <ExternalLink className="h-3.5 w-3.5" />
          </a>
        )}
      </div>
    );
  }

  return (
    <>
      <div className="relative overflow-hidden rounded-btn border border-border bg-white">
        {failed ? (
          <div className="flex h-36 w-full flex-col items-center justify-center gap-1 bg-app-bg text-[11px] text-muted">
            <ImageOff className="h-5 w-5" />
            <span>Preview unavailable</span>
          </div>
        ) : (
          <button
            type="button"
            onClick={() => setLightboxOpen(true)}
            className="block w-full focus:outline-none"
            title="Click to enlarge"
          >
            <img
              src={url}
              alt={fileName}
              className={className}
              loading="lazy"
              onError={() => setFailed(true)}
            />
          </button>
        )}
      </div>

      {lightboxOpen && !failed && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4"
          onClick={() => setLightboxOpen(false)}
        >
          <div
            className="relative max-h-[90vh] max-w-4xl overflow-hidden rounded-card bg-white p-2 shadow-xl"
            onClick={(e) => e.stopPropagation()}
          >
            <button
              type="button"
              onClick={() => setLightboxOpen(false)}
              className="absolute right-3 top-3 flex h-9 w-9 items-center justify-center rounded-full bg-black/70 text-white hover:bg-black"
              aria-label="Close preview"
            >
              <X className="h-5 w-5" />
            </button>
            <img src={url} alt={fileName} className="max-h-[80vh] w-auto rounded object-contain" />
            <div className="mt-2 flex items-center justify-between gap-3 px-2 pb-1 text-[12px] text-ink">
              <span className="truncate font-medium">{fileName}</span>
              {url.startsWith('http') && (
                <a
                  href={url}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1 font-medium text-primary hover:underline shrink-0"
                >
                  Open original <ExternalLink className="h-3.5 w-3.5" />
                </a>
              )}
            </div>
          </div>
        </div>
      )}
    </>
  );
}
