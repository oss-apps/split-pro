import imageCompression from 'browser-image-compression';
import { UploadResponseSchema } from '~/types/notifications';
import { receiptScanResponseSchema } from '~/types/receipt';

import '~/env';

const compressImage = async (file: File, maxSizeMB: number) => {
  if (!file.type.startsWith('image/')) {
    return file;
  }

  return imageCompression(file, {
    maxSizeMB,
    maxWidthOrHeight: 1920,
    useWebWorker: true,
    fileType: 'image/jpeg',
  });
};

export const validateUploadSize = (file: File, maxSizeMB: number) => {
  const maxSize = maxSizeMB * 1024 * 1024;
  return file.size <= maxSize;
};

export const prepareImageForUpload = async (file: File, maxSizeMB: number) =>
  compressImage(file, maxSizeMB);

const upload = (file: File, scan: boolean, signal?: AbortSignal) => {
  const formData = new FormData();
  formData.append('file', file);

  return fetch('/api/v1/upload', {
    method: 'POST',
    body: formData,
    headers: scan ? { 'x-splitpro-scan-receipt': '1' } : undefined,
    signal,
  });
};

export const uploadImage = async (file: File, signal?: AbortSignal) => {
  const response = await upload(file, false, signal);
  if (!response.ok) {
    throw new Error(response.statusText);
  }

  const data: unknown = await response.json();
  const validated = UploadResponseSchema.safeParse(data);
  if (!validated.success) {
    throw new Error('Invalid upload response');
  }

  return validated.data.key;
};

export const importReceipt = async (file: File, signal: AbortSignal) => {
  const response = await upload(file, true, signal);
  if (503 === response.status) {
    return 'busy';
  }
  if (!response.ok) {
    return null;
  }
  const data: unknown = await response.json();
  return receiptScanResponseSchema.parse(data).receipt;
};

export const toImageSrc = (value?: string | null) => {
  if (!value) {
    return undefined;
  }

  if (value.startsWith('http://') || value.startsWith('https://') || value.startsWith('/')) {
    return value;
  }

  return `/api/files/${value}`;
};
