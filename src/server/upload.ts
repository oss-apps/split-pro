import { randomUUID } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import type { NextApiRequest, NextApiResponse } from 'next';
import sharp from 'sharp';

import { env } from '~/env';

import { type File, formidable } from 'formidable';
import { fileExists } from '~/utils/file';
import { getUploadDir } from '~/server/uploads';
import { scanReceipt } from '~/server/receiptScan';

/**
 * Store a multipart `file` upload as WebP (plus thumbnail) for the given user
 * and respond with its file key, or scan the image without storing an attachment.
 * Serves `/api/v1/upload` (API key or cookie session), which must disable
 * Next's body parser and authenticate the request beforehand.
 */
export const handleUpload = async (req: NextApiRequest, res: NextApiResponse, userId: number) => {
  const scan = '1' === req.headers['x-splitpro-scan-receipt'];
  const form = formidable({
    keepExtensions: true,
    maxFileSize: env.UPLOAD_MAX_FILE_SIZE_MB * 1024 * 1024,
    ...(scan && { maxFiles: 1, filter: ({ name }) => 'file' === name }),
  });

  let uploadedFile: File | undefined = undefined;

  try {
    const [, files] = await form.parse(req);
    uploadedFile = files.file?.[0];

    if (!uploadedFile) {
      return res.status(400).json({ error: 'No file provided' });
    }

    const fileBuffer = await fs.readFile(uploadedFile.filepath);
    if (scan) {
      if (res.destroyed) {
        return;
      }

      const controller = new AbortController();
      const abortScan = () => controller.abort();
      res.once('close', abortScan);
      try {
        const receipt = await scanReceipt(fileBuffer, controller.signal);
        if (controller.signal.aborted) {
          return;
        }
        if ('busy' === receipt) {
          return res.status(503).json({ error: 'Receipt scanner busy' });
        }
        return res.status(200).json({ receipt });
      } finally {
        res.off('close', abortScan);
      }
    }

    const uploadDir = getUploadDir();
    const userDir = path.join(uploadDir, String(userId));

    if (!(await fileExists(userDir))) {
      await fs.mkdir(userDir, { recursive: true });
    }

    const fileUUID = randomUUID();
    const fileName = `${fileUUID}.webp`;
    const thumbName = `${fileUUID}-thumb.webp`;
    const finalPath = path.join(userDir, fileName);
    const thumbPath = path.join(userDir, thumbName);

    let stored = false;
    try {
      await sharp(fileBuffer)
        .autoOrient()
        .resize({ width: 1200, withoutEnlargement: true })
        .webp({ quality: 80 })
        .toFile(finalPath);

      await sharp(fileBuffer).autoOrient().resize(200).webp({ quality: 60 }).toFile(thumbPath);

      if (res.destroyed) {
        return;
      }

      res.status(200).json({ key: `${userId}/${fileName}` });
      stored = true;
    } finally {
      if (!stored) {
        await Promise.allSettled([fs.unlink(finalPath), fs.unlink(thumbPath)]);
      }
    }
  } catch (error) {
    if (res.destroyed) {
      return;
    }
    console.error('Upload error:', error);
    return res.status(500).json({ error: 'Internal Server Error' });
  } finally {
    try {
      if (uploadedFile) {
        await fs.unlink(uploadedFile.filepath);
      }
    } catch {
      // Ignore errors
    }
  }
};
