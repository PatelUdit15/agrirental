import React, { useEffect, useRef, useState } from 'react';
import { Camera, Upload, RefreshCw, CheckCircle2, Cloud } from 'lucide-react';
import { Button, StatusBadge } from '../../../components/shared/index.js';
import { MediaPreview } from './MediaPreview.jsx';
import { operatorApi } from '../operatorApi.js';
import { useToast } from '../../../context/ToastContext.jsx';
import { extractErrorMessage } from '../../../utils/format.js';

/**
 * Reusable mobile-first Cloudinary media uploader for each step of the Execute workflow.
 * Supports direct rear-camera capture on mobile, file selection, instant local preview,
 * upload progress bar, retry on failure, and clickable lightbox zoom.
 */
export function StepPhotoUploader({
  jobId,
  label,
  category = 'FIELD_COMPLETION',
  caption = '',
  equipmentId = '',
  required = false,
  value = '',
  existingFileName = '',
  helperText = 'PNG, JPG, WEBP or PDF up to 5 MB — uploaded directly to Cloudinary',
  onUploaded,
  onUploadingChange,
  accept = '.png,.jpg,.jpeg,.webp,.pdf',
  previewClassName = 'h-44 w-full object-cover',
}) {
  const toast = useToast();
  const cameraInputRef = useRef(null);
  const fileInputRef = useRef(null);

  const [uploading, setUploading] = useState(false);
  const [progress, setProgress] = useState(0);
  const [localPreview, setLocalPreview] = useState('');
  const [fileName, setFileName] = useState(existingFileName || '');
  const [failedFile, setFailedFile] = useState(null);
  const [uploadedProvider, setUploadedProvider] = useState('');

  useEffect(() => {
    if (existingFileName && !fileName) {
      setFileName(existingFileName);
    }
  }, [existingFileName, fileName]);

  useEffect(() => {
    return () => {
      if (localPreview && localPreview.startsWith('blob:')) {
        URL.revokeObjectURL(localPreview);
      }
    };
  }, [localPreview]);

  const setBusy = (next) => {
    setUploading(next);
    if (onUploadingChange) onUploadingChange(next);
  };

  const handleFile = async (file) => {
    if (!file) return;
    if (localPreview && localPreview.startsWith('blob:')) {
      URL.revokeObjectURL(localPreview);
    }
    setLocalPreview(URL.createObjectURL(file));
    setFileName(file.name);
    setFailedFile(null);
    setBusy(true);
    setProgress(0);

    try {
      const photo = await operatorApi.uploadPhoto(jobId, file, {
        category,
        caption,
        equipmentId,
        onProgress: setProgress,
      });
      setUploadedProvider(photo.storageProvider || 'CLOUDINARY');
      if (onUploaded) onUploaded(photo);
      toast.success(`${label || 'Photo'} uploaded to Cloudinary`);
    } catch (err) {
      setFailedFile(file);
      toast.error(extractErrorMessage(err, 'Photo upload failed. Tap Retry.'));
    } finally {
      setBusy(false);
    }
  };

  const previewUrl = localPreview || value;
  const isUploaded = Boolean(value && value.startsWith('http'));

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-[13px] font-medium text-ink">
          {label}
          {required ? (
            <span className="ml-1.5 inline-flex items-center rounded bg-[#fef2f2] px-1.5 py-0.5 text-[10px] font-semibold text-danger">
              Required
            </span>
          ) : (
            <span className="ml-1.5 text-[11px] font-normal text-muted">(Optional)</span>
          )}
        </p>
        {isUploaded && !uploading && !failedFile && (
          <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-success">
            <CheckCircle2 className="h-3.5 w-3.5" /> Saved
          </span>
        )}
      </div>

      <div className="grid grid-cols-2 gap-2">
        <button
          type="button"
          disabled={uploading}
          onClick={() => cameraInputRef.current?.click()}
          className="flex min-h-[44px] items-center justify-center gap-2 rounded-btn border border-dashed border-primary/60 bg-primary/5 px-3 py-2.5 text-[13px] font-medium text-primary hover:bg-secondary/40 disabled:opacity-50"
        >
          <Camera className="h-4 w-4 shrink-0" />
          <span>{uploading ? 'Uploading...' : 'Take Photo'}</span>
        </button>
        <button
          type="button"
          disabled={uploading}
          onClick={() => fileInputRef.current?.click()}
          className="flex min-h-[44px] items-center justify-center gap-2 rounded-btn border border-dashed border-border bg-app-bg px-3 py-2.5 text-[13px] font-medium text-ink hover:bg-secondary/30 disabled:opacity-50"
        >
          <Upload className="h-4 w-4 shrink-0" />
          <span>Choose File</span>
        </button>
      </div>

      <input
        ref={cameraInputRef}
        type="file"
        accept="image/*"
        capture="environment"
        className="hidden"
        onChange={(e) => {
          const file = e.target.files?.[0];
          if (file) handleFile(file);
          e.target.value = '';
        }}
      />
      <input
        ref={fileInputRef}
        type="file"
        accept={accept}
        className="hidden"
        onChange={(e) => {
          const file = e.target.files?.[0];
          if (file) handleFile(file);
          e.target.value = '';
        }}
      />

      {helperText && <p className="text-[11px] text-muted">{helperText}</p>}

      {previewUrl && (
        <div className="rounded-btn border border-border bg-white p-2.5 space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2 text-[12px]">
            <span className="font-medium text-ink truncate max-w-[220px]">
              {uploading ? `Uploading: ${fileName}` : fileName || `${category} photo`}
            </span>
            {isUploaded && !uploading && (
              <span className="inline-flex items-center gap-1 rounded bg-[#f0fdf4] px-1.5 py-0.5 text-[10px] font-semibold text-[#166534]">
                <Cloud className="h-3 w-3" /> {uploadedProvider || 'Cloudinary'}
              </span>
            )}
            {failedFile && <StatusBadge status="DISPUTED" label="Upload Failed" />}
          </div>

          {uploading && (
            <div className="space-y-1">
              <div className="flex justify-between text-[11px] text-muted">
                <span>Uploading to Cloudinary...</span>
                <span>{progress}%</span>
              </div>
              <div className="h-2 w-full overflow-hidden rounded-full bg-border">
                <div
                  className="h-full bg-primary transition-all"
                  style={{ width: `${progress}%` }}
                />
              </div>
            </div>
          )}

          <MediaPreview
            url={previewUrl}
            fileName={fileName || 'photo'}
            className={previewClassName}
          />

          {failedFile && (
            <Button
              type="button"
              variant="outline"
              size="sm"
              icon={RefreshCw}
              onClick={() => handleFile(failedFile)}
              className="min-h-[40px]"
            >
              Retry Upload ({failedFile.name})
            </Button>
          )}
        </div>
      )}
    </div>
  );
}
