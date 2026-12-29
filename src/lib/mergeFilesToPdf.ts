'use client';

import { PDFDocument } from 'pdf-lib';

const IMAGE_EXTENSIONS = new Set(['jpg', 'jpeg', 'png', 'webp', 'gif']);

export function isImageFile(file: File): boolean {
  if (file.type.startsWith('image/')) return true;
  const ext = file.name.split('.').pop()?.toLowerCase() || '';
  return IMAGE_EXTENSIONS.has(ext);
}

export function isPdfFile(file: File): boolean {
  if (file.type === 'application/pdf') return true;
  return file.name.toLowerCase().endsWith('.pdf');
}

/**
 * Renders any browser-supported image file onto an offscreen canvas (respecting
 * EXIF orientation via createImageBitmap when available, capping huge phone photos
 * to 1800px max edge, and flattening transparency onto white) and returns JPEG bytes.
 */
async function imageFileToNormalizedJpeg(
  file: File,
  maxDimension = 1800,
  quality = 0.86
): Promise<{ bytes: Uint8Array; width: number; height: number }> {
  let source: CanvasImageSource;
  let naturalWidth: number;
  let naturalHeight: number;
  let cleanup: (() => void) | null = null;

  if (typeof createImageBitmap === 'function') {
    const bitmap = await createImageBitmap(file, {
      imageOrientation: 'from-image',
    });
    source = bitmap;
    naturalWidth = bitmap.width;
    naturalHeight = bitmap.height;
    cleanup = () => bitmap.close();
  } else {
    const objectUrl = URL.createObjectURL(file);
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error(`Could not decode image "${file.name}".`));
      el.src = objectUrl;
    });
    source = img;
    naturalWidth = img.naturalWidth || img.width;
    naturalHeight = img.naturalHeight || img.height;
    cleanup = () => URL.revokeObjectURL(objectUrl);
  }

  try {
    const longestEdge = Math.max(naturalWidth, naturalHeight);
    const scale = longestEdge > maxDimension ? maxDimension / longestEdge : 1;
    const targetWidth = Math.max(1, Math.round(naturalWidth * scale));
    const targetHeight = Math.max(1, Math.round(naturalHeight * scale));

    const canvas = document.createElement('canvas');
    canvas.width = targetWidth;
    canvas.height = targetHeight;

    const ctx = canvas.getContext('2d');
    if (!ctx) {
      throw new Error('Browser canvas context unavailable for PDF conversion.');
    }

    // White background prevents transparent PNGs from rendering black in PDFs
    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(0, 0, targetWidth, targetHeight);
    ctx.drawImage(source, 0, 0, targetWidth, targetHeight);

    const blob = await new Promise<Blob>((resolve, reject) => {
      canvas.toBlob(
        (b) => (b ? resolve(b) : reject(new Error(`Failed to encode "${file.name}".`))),
        'image/jpeg',
        quality
      );
    });

    const buffer = await blob.arrayBuffer();
    return {
      bytes: new Uint8Array(buffer),
      width: targetWidth,
      height: targetHeight,
    };
  } finally {
    cleanup?.();
  }
}

/**
 * Combines one or more image files (JPEG, PNG, WEBP, GIF) and/or PDF files into a
 * single multi-page PDF file in the exact order provided.
 */
export async function mergeFilesToPdf(params: {
  files: File[];
  outputFileName: string;
  onProgress?: (current: number, total: number) => void;
}): Promise<{ file: File; pageCount: number }> {
  const { files, outputFileName, onProgress } = params;
  if (files.length === 0) {
    throw new Error('No files selected to combine.');
  }

  const mergedPdf = await PDFDocument.create();
  let totalPages = 0;

  for (let i = 0; i < files.length; i++) {
    const item = files[i];
    onProgress?.(i + 1, files.length);

    if (isPdfFile(item)) {
      const pdfBytes = await item.arrayBuffer();
      const srcPdf = await PDFDocument.load(pdfBytes, { ignoreEncryption: true });
      const copiedPages = await mergedPdf.copyPages(srcPdf, srcPdf.getPageIndices());
      for (const page of copiedPages) {
        mergedPdf.addPage(page);
        totalPages += 1;
      }
    } else if (isImageFile(item)) {
      const { bytes, width, height } = await imageFileToNormalizedJpeg(item);
      const embeddedImage = await mergedPdf.embedJpg(bytes);

      // Fit cleanly to A4 width (portrait: 595.28pt, landscape: 841.89pt) while preserving exact aspect ratio
      const isLandscape = width > height;
      const pageWidth = isLandscape ? 841.89 : 595.28;
      const pageHeight = (height / width) * pageWidth;

      const page = mergedPdf.addPage([pageWidth, pageHeight]);
      page.drawImage(embeddedImage, {
        x: 0,
        y: 0,
        width: pageWidth,
        height: pageHeight,
      });
      totalPages += 1;
    } else {
      throw new Error(
        `"${item.name}" cannot be combined into a multi-page PDF. Select images (JPEG, PNG, WEBP) and/or PDFs.`
      );
    }
  }

  const savedBytes = await mergedPdf.save();
  const safeBase = outputFileName
    .replace(/\.pdf$/i, '')
    .replace(/[^a-zA-Z0-9_-]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '') || 'past-question';

  const pdfBytes = new Uint8Array(savedBytes);
  const file = new File([pdfBytes], `${safeBase}.pdf`, {
    type: 'application/pdf',
    lastModified: Date.now(),
  });

  return { file, pageCount: totalPages };
}
