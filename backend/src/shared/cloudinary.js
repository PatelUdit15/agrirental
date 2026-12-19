import { v2 as cloudinary } from 'cloudinary';
import { env } from '../config/env.js';

let configured = false;

export function isCloudinaryConfigured() {
  return Boolean(env.CLOUDINARY_URL && env.CLOUDINARY_URL.startsWith('cloudinary://'));
}

function ensureConfigured() {
  if (!isCloudinaryConfigured()) {
    throw new Error('CLOUDINARY_URL is not configured in backend/.env (expected cloudinary://api_key:api_secret@cloud_name)');
  }
  if (!configured) {
    const parsed = new URL(env.CLOUDINARY_URL);
    cloudinary.config({
      cloud_name: parsed.hostname,
      api_key: decodeURIComponent(parsed.username),
      api_secret: decodeURIComponent(parsed.password),
      secure: true,
    });
    configured = true;
  }
}

export function uploadBufferToCloudinary({
  buffer,
  folder,
  publicId,
  originalName,
  tags = [],
}) {
  ensureConfigured();
  const targetFolder = [env.CLOUDINARY_FOLDER, folder].filter(Boolean).join('/');

  return new Promise((resolve, reject) => {
    const stream = cloudinary.uploader.upload_stream(
      {
        folder: targetFolder,
        public_id: publicId || undefined,
        resource_type: 'auto',
        use_filename: Boolean(originalName),
        unique_filename: true,
        overwrite: false,
        tags: ['dharti-erp', ...tags],
      },
      (error, result) => {
        if (error) return reject(error);
        return resolve({
          url: result.url,
          secureUrl: result.secure_url,
          publicId: result.public_id,
          resourceType: result.resource_type,
          format: result.format,
          bytes: result.bytes,
          storageProvider: 'CLOUDINARY',
        });
      }
    );
    stream.end(buffer);
  });
}

export async function uploadFilePathToCloudinary({ filePath, folder, publicId, tags = [] }) {
  ensureConfigured();
  const targetFolder = [env.CLOUDINARY_FOLDER, folder].filter(Boolean).join('/');
  const result = await cloudinary.uploader.upload(filePath, {
    folder: targetFolder,
    public_id: publicId || undefined,
    resource_type: 'auto',
    unique_filename: true,
    overwrite: false,
    tags: ['dharti-erp', ...tags],
  });
  return {
    url: result.url,
    secureUrl: result.secure_url,
    publicId: result.public_id,
    resourceType: result.resource_type,
    format: result.format,
    bytes: result.bytes,
    storageProvider: 'CLOUDINARY',
  };
}

export async function deleteCloudinaryAsset(publicId, resourceType = 'image') {
  ensureConfigured();
  return cloudinary.uploader.destroy(publicId, { resource_type: resourceType });
}
