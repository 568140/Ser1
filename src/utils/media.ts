import { APP_LIMITS } from '../types/appTypes';

const ALLOWED_IMAGE_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp', 'image/gif']);
const ALLOWED_VIDEO_TYPES = new Set(['video/mp4', 'video/webm', 'video/quicktime']);
const ALLOWED_DOC_EXTENSIONS = new Set([
  'pdf',
  'txt',
  'csv',
  'json',
  'doc',
  'docx',
  'xls',
  'xlsx',
  'ppt',
  'pptx',
  'zip',
  'md',
]);

export function formatMediaDuration(totalSeconds: number): string {
  const safe = Math.max(0, Math.floor(totalSeconds));
  const mins = Math.floor(safe / 60);
  const secs = safe % 60;
  return `${mins}:${String(secs).padStart(2, '0')}`;
}

export function formatFileSize(bytes?: number): string {
  if (!bytes || bytes <= 0) return '';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export async function blobToBase64(blob: Blob): Promise<string> {
  const buffer = await blob.arrayBuffer();
  const bytes = new Uint8Array(buffer);
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const slice = bytes.subarray(i, i + chunkSize);
    binary += String.fromCharCode(...slice);
  }
  return btoa(binary);
}

export function base64ToBlobUrl(base64: string, mime: string): string {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  const blob = new Blob([bytes], { type: mime });
  return URL.createObjectURL(blob);
}

export function pickSupportedAudioMimeType(): string {
  if (typeof MediaRecorder === 'undefined') return '';
  const candidates = [
    'audio/webm;codecs=opus',
    'audio/webm',
    'audio/mp4',
    'audio/ogg;codecs=opus',
    'audio/ogg',
  ];
  for (const mime of candidates) {
    if (MediaRecorder.isTypeSupported(mime)) return mime;
  }
  return '';
}

function loadHtmlImage(file: File): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(url);
      resolve(img);
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error('تعذر قراءة ملف الصورة.'));
    };
    img.src = url;
  });
}

function canvasToBlob(canvas: HTMLCanvasElement, mime: string, quality: number): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (blob) => {
        if (blob) resolve(blob);
        else reject(new Error('تعذر ضغط الصورة.'));
      },
      mime,
      quality,
    );
  });
}

/**
 * Resizes and compresses an image strictly below maxBytesTarget so the E2EE
 * AES-GCM ciphertext fits safely inside a single Firestore message document.
 */
export async function compressImageForE2ee(
  file: File,
  maxBytesTarget: number = APP_LIMITS.maxRawMediaBytes,
  maxDimStart: number = APP_LIMITS.maxImageDimensionPx,
): Promise<{
  mime: string;
  base64: string;
  width: number;
  height: number;
  sizeBytes: number;
}> {
  if (!ALLOWED_IMAGE_TYPES.has(file.type)) {
    throw new Error('يرجى اختيار صورة بصيغة JPG أو PNG أو WebP.');
  }
  if (file.size > 15 * 1024 * 1024) {
    throw new Error('حجم الصورة كبير جداً (الحد الأقصى 15 ميجابايت قبل الضغط).');
  }

  const img = await loadHtmlImage(file);
  const srcW = img.naturalWidth || img.width;
  const srcH = img.naturalHeight || img.height;
  if (!srcW || !srcH) {
    throw new Error('أبعاد الصورة غير صالحة.');
  }

  const dimensionSteps = [maxDimStart, 720, 560, 420, 320].filter((d) => d <= maxDimStart);
  const qualitySteps = [0.78, 0.64, 0.5, 0.38];
  const targetMime = 'image/webp';

  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('المتصفح لا يدعم معالجة الصور.');
  }

  for (const maxDim of dimensionSteps) {
    const scale = Math.min(1, maxDim / Math.max(srcW, srcH));
    const width = Math.max(1, Math.round(srcW * scale));
    const height = Math.max(1, Math.round(srcH * scale));
    canvas.width = width;
    canvas.height = height;
    ctx.clearRect(0, 0, width, height);
    ctx.drawImage(img, 0, 0, width, height);

    for (const quality of qualitySteps) {
      let blob = await canvasToBlob(canvas, targetMime, quality);
      if (blob.type !== targetMime) {
        blob = await canvasToBlob(canvas, 'image/jpeg', quality);
      }
      if (blob.size <= maxBytesTarget) {
        const base64 = await blobToBase64(blob);
        return {
          mime: blob.type || 'image/jpeg',
          base64,
          width,
          height,
          sizeBytes: blob.size,
        };
      }
    }
  }

  throw new Error('تعذر ضغط الصورة إلى حجم مناسب للإرسال المشفّر.');
}

export async function compressAvatarDataUrl(file: File): Promise<string> {
  const compressed = await compressImageForE2ee(file, 45000, 192);
  const url = `data:${compressed.mime};base64,${compressed.base64}`;
  if (url.length > APP_LIMITS.maxAvatarDataUrlLength) {
    throw new Error('حجم الصورة الشخصية كبير جداً.');
  }
  return url;
}

export async function prepareVideoForE2ee(file: File): Promise<{
  mime: string;
  base64: string;
  fileName: string;
  sizeBytes: number;
  durationSec?: number;
}> {
  if (!ALLOWED_VIDEO_TYPES.has(file.type) && !file.type.startsWith('video/')) {
    throw new Error('صيغة الفيديو غير مدعومة. اختر MP4 أو WebM أو MOV.');
  }
  if (file.size > APP_LIMITS.maxRawMediaBytes) {
    throw new Error(
      `حجم الفيديو (${formatFileSize(file.size)}) يتجاوز الحد المجاني للتشفير داخل مستند واحد (480 KB). اختر مقطعاً أقصر أو مضغوطاً.`,
    );
  }
  const base64 = await blobToBase64(file);
  return {
    mime: file.type || 'video/mp4',
    base64,
    fileName: file.name.slice(0, 120) || 'video.mp4',
    sizeBytes: file.size,
  };
}

export async function prepareDocumentForE2ee(file: File): Promise<{
  mime: string;
  base64: string;
  fileName: string;
  sizeBytes: number;
}> {
  const ext = (file.name.split('.').pop() || '').toLowerCase();
  if (!ALLOWED_DOC_EXTENSIONS.has(ext) && file.type !== 'application/pdf') {
    throw new Error('نوع الملف غير مسموح به. الصيغ المدعومة: PDF، مستندات Office، TXT، CSV، JSON، ZIP.');
  }
  if (file.size > APP_LIMITS.maxRawMediaBytes) {
    throw new Error(
      `حجم الملف (${formatFileSize(file.size)}) يتجاوز الحد المجاني للتخزين المشفّر داخل Firestore (480 KB).`,
    );
  }
  if (file.size === 0) {
    throw new Error('الملف فارغ ولا يمكن إرساله.');
  }
  const base64 = await blobToBase64(file);
  return {
    mime: file.type || (ext === 'pdf' ? 'application/pdf' : 'application/octet-stream'),
    base64,
    fileName: file.name.slice(0, 120) || `document.${ext || 'bin'}`,
    sizeBytes: file.size,
  };
}

/**
 * Generates a deterministic compact fallback waveform if live analyser samples are unavailable.
 */
export function buildFallbackWaveform(seed: string, bars = 24): number[] {
  let hash = 2166136261;
  for (let i = 0; i < seed.length; i += 1) {
    hash ^= seed.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  const out: number[] = [];
  for (let i = 0; i < bars; i += 1) {
    hash = Math.imul(hash ^ (i * 37), 16777619);
    const val = ((hash >>> 0) % 100) / 100;
    out.push(Math.round((0.2 + val * 0.78) * 100) / 100);
  }
  return out;
}

export function normalizeWaveformBars(raw: number[], targetBars = 24): number[] {
  if (!raw || raw.length === 0) return buildFallbackWaveform('voice', targetBars);
  const out: number[] = [];
  const step = raw.length / targetBars;
  for (let i = 0; i < targetBars; i += 1) {
    const start = Math.floor(i * step);
    const end = Math.max(start + 1, Math.floor((i + 1) * step));
    let sum = 0;
    let count = 0;
    for (let j = start; j < end && j < raw.length; j += 1) {
      sum += raw[j];
      count += 1;
    }
    const avg = count > 0 ? sum / count : 0.25;
    out.push(Math.max(0.14, Math.min(1, Math.round(avg * 100) / 100)));
  }
  return out;
}
