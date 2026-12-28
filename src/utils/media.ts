import { Capacitor } from '@capacitor/core';
import { Directory, Filesystem } from '@capacitor/filesystem';
import { Share } from '@capacitor/share';
import { APP_LIMITS } from '../types/appTypes';

const ALLOWED_IMAGE_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp', 'image/gif']);

export function formatMediaDuration(totalSeconds: number): string {
  const safe = Math.max(0, Math.floor(totalSeconds));
  const mins = Math.floor(safe / 60);
  const secs = safe % 60;
  return `${mins}:${String(secs).padStart(2, '0')}`;
}

export function formatFileSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 ب';
  if (bytes < 1024) return `${Math.round(bytes)} ب`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(bytes < 10 * 1024 ? 1 : 0)} ك.ب`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} م.ب`;
}

export function sanitizeFileName(raw: string): string {
  const cleaned = raw
    .replace(/[\\/:*?"<>|\u0000-\u001F]/g, '_')
    .replace(/\s+/g, ' ')
    .trim();
  const safe = cleaned || 'document';
  if (safe.length <= APP_LIMITS.maxFileNameLength) return safe;
  const dotIdx = safe.lastIndexOf('.');
  if (dotIdx > 0 && safe.length - dotIdx <= 12) {
    const ext = safe.slice(dotIdx);
    return `${safe.slice(0, APP_LIMITS.maxFileNameLength - ext.length)}${ext}`;
  }
  return safe.slice(0, APP_LIMITS.maxFileNameLength);
}

export function getFileExtension(fileName?: string, mime?: string): string {
  if (fileName) {
    const dot = fileName.lastIndexOf('.');
    if (dot >= 0 && dot < fileName.length - 1) {
      const ext = fileName.slice(dot + 1).replace(/[^a-zA-Z0-9]/g, '').toLowerCase();
      if (ext && ext.length <= 8) return ext;
    }
  }
  const m = (mime || '').toLowerCase();
  if (m.includes('pdf')) return 'pdf';
  if (m.includes('webp')) return 'webp';
  if (m.includes('png')) return 'png';
  if (m.includes('jpeg') || m.includes('jpg')) return 'jpg';
  if (m.includes('gif')) return 'gif';
  if (m.includes('webm')) return 'webm';
  if (m.includes('mp4')) return 'mp4';
  if (m.includes('ogg')) return 'ogg';
  if (m.includes('mpeg') || m.includes('mp3')) return 'mp3';
  if (m.includes('wordprocessingml') || m.includes('msword')) return 'docx';
  if (m.includes('spreadsheetml') || m.includes('excel')) return 'xlsx';
  if (m.includes('presentationml') || m.includes('powerpoint')) return 'pptx';
  if (m.includes('zip')) return 'zip';
  if (m.includes('json')) return 'json';
  if (m.includes('csv')) return 'csv';
  if (m.includes('text/plain')) return 'txt';
  return 'bin';
}

export function inferDownloadFileName(
  msgType: 'image' | 'video' | 'audio' | 'file',
  mime: string,
  fileName?: string,
  createdAtMs?: number,
): string {
  if (msgType === 'file' && fileName) return sanitizeFileName(fileName);
  const ext = getFileExtension(fileName, mime);
  const stamp = createdAtMs ? new Date(createdAtMs).toISOString().slice(0, 10) : 'file';
  if (msgType === 'image') return `image_${stamp}.${ext}`;
  if (msgType === 'video') return `video_${stamp}.${ext}`;
  if (msgType === 'audio') return `voice_${stamp}.${ext}`;
  return `document_${stamp}.${ext}`;
}

export function triggerBrowserDownload(url: string, fileName: string): void {
  const link = document.createElement('a');
  link.href = url;
  link.download = sanitizeFileName(fileName);
  link.rel = 'noopener';
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
}

/**
 * Saves or shares a media/document file seamlessly across Web and Capacitor Android APK.
 * On Android WebView, plain <a download> on blob URLs is often ignored, so we write to
 * app cache via Capacitor Filesystem and open the native Android share/save sheet.
 */
export async function saveMediaFile(
  source: { url?: string; base64?: string; mime?: string },
  fileName: string,
): Promise<void> {
  const safeName = sanitizeFileName(fileName);

  if (Capacitor.isNativePlatform()) {
    let base64Data = source.base64;
    if (!base64Data && source.url) {
      const resp = await fetch(source.url);
      const blob = await resp.blob();
      base64Data = await blobToBase64(blob);
    }
    if (!base64Data) {
      throw new Error('تعذر تجهيز الملف للحفظ.');
    }
    const written = await Filesystem.writeFile({
      path: safeName,
      data: base64Data,
      directory: Directory.Cache,
      recursive: true,
    });
    await Share.share({
      title: safeName,
      url: written.uri,
      dialogTitle: 'حفظ أو مشاركة الملف',
    });
    return;
  }

  if (source.url) {
    triggerBrowserDownload(source.url, safeName);
    return;
  }
  if (source.base64) {
    const tempUrl = base64ToBlobUrl(source.base64, source.mime || 'application/octet-stream');
    triggerBrowserDownload(tempUrl, safeName);
    window.setTimeout(() => URL.revokeObjectURL(tempUrl), 60_000);
    return;
  }
  throw new Error('تعذر تجهيز الملف للتحميل.');
}

export function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const slice = bytes.subarray(i, i + chunkSize);
    binary += String.fromCharCode(...slice);
  }
  return btoa(binary);
}

export function base64ToBytes(base64: string): Uint8Array {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

export async function blobToBase64(blob: Blob): Promise<string> {
  const buffer = await blob.arrayBuffer();
  return bytesToBase64(new Uint8Array(buffer));
}

export function base64ToBlobUrl(base64: string, mime: string): string {
  const bytes = base64ToBytes(base64);
  const blob = new Blob([bytes.buffer as ArrayBuffer], { type: mime || 'application/octet-stream' });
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
 * Resizes and compresses an image strictly below APP_LIMITS.maxRawMediaBytes so the
 * E2EE AES-GCM ciphertext fits safely inside a single Firestore message document.
 */
export async function compressImageForE2ee(file: File): Promise<{
  mime: string;
  base64: string;
  width: number;
  height: number;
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

  const dimensionSteps = [APP_LIMITS.maxImageDimensionPx, 760, 600, 480];
  const qualitySteps = [0.78, 0.65, 0.52, 0.42];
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
      if (blob.size <= APP_LIMITS.maxRawMediaBytes) {
        const base64 = await blobToBase64(blob);
        return {
          mime: blob.type || 'image/jpeg',
          base64,
          width,
          height,
        };
      }
    }
  }

  throw new Error('تعذر ضغط الصورة إلى حجم مناسب للإرسال المشفّر.');
}

/**
 * Center-crops and compresses a profile picture into a tiny square data URL
 * so it syncs swiftly inside Firestore account and conversation documents.
 */
export async function compressAvatarForE2ee(file: File): Promise<string> {
  if (!ALLOWED_IMAGE_TYPES.has(file.type)) {
    throw new Error('يرجى اختيار صورة شخصية بصيغة JPG أو PNG أو WebP.');
  }
  if (file.size > 12 * 1024 * 1024) {
    throw new Error('حجم الصورة كبير جداً.');
  }

  const img = await loadHtmlImage(file);
  const srcW = img.naturalWidth || img.width;
  const srcH = img.naturalHeight || img.height;
  if (!srcW || !srcH) {
    throw new Error('أبعاد الصورة غير صالحة.');
  }

  const side = Math.min(srcW, srcH);
  const sx = Math.max(0, Math.floor((srcW - side) / 2));
  const sy = Math.max(0, Math.floor((srcH - side) / 2));

  const sizes = [192, 144, 112];
  const qualities = [0.78, 0.64, 0.5];
  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('المتصفح لا يدعم معالجة الصور.');

  for (const dim of sizes) {
    canvas.width = dim;
    canvas.height = dim;
    ctx.clearRect(0, 0, dim, dim);
    ctx.drawImage(img, sx, sy, side, side, 0, 0, dim, dim);

    for (const quality of qualities) {
      let blob = await canvasToBlob(canvas, 'image/webp', quality);
      if (blob.type !== 'image/webp') {
        blob = await canvasToBlob(canvas, 'image/jpeg', quality);
      }
      const base64 = await blobToBase64(blob);
      const dataUrl = `data:${blob.type || 'image/jpeg'};base64,${base64}`;
      if (dataUrl.length <= APP_LIMITS.maxAvatarDataUrlLength - 1000) {
        return dataUrl;
      }
    }
  }

  throw new Error('تعذر ضغط الصورة الشخصية.');
}

const ALLOWED_VIDEO_TYPES = new Set([
  'video/mp4',
  'video/webm',
  'video/quicktime',
  'video/ogg',
  'video/x-m4v',
]);

function isAllowedVideoFile(file: File): boolean {
  if (ALLOWED_VIDEO_TYPES.has(file.type)) return true;
  return /\.(mp4|webm|mov|m4v|ogv)$/i.test(file.name);
}

function pickSupportedVideoMimeType(): string {
  if (typeof MediaRecorder === 'undefined') return '';
  const candidates = [
    'video/webm;codecs=vp8,opus',
    'video/webm;codecs=vp9,opus',
    'video/webm;codecs=vp8',
    'video/webm',
    'video/mp4',
  ];
  for (const mime of candidates) {
    if (MediaRecorder.isTypeSupported(mime)) return mime;
  }
  return '';
}

function captureVideoFrameBase64(
  video: HTMLVideoElement,
  maxSide = 320,
): { thumbBase64: string; thumbMime: string } {
  const vw = video.videoWidth || 320;
  const vh = video.videoHeight || 180;
  const scale = Math.min(1, maxSide / Math.max(vw, vh));
  const w = Math.max(1, Math.round(vw * scale));
  const h = Math.max(1, Math.round(vh * scale));
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  if (!ctx) return { thumbBase64: '', thumbMime: 'image/jpeg' };
  ctx.drawImage(video, 0, 0, w, h);
  try {
    const webp = canvas.toDataURL('image/webp', 0.55);
    if (webp.startsWith('data:image/webp;base64,')) {
      return { thumbBase64: webp.split(',')[1] || '', thumbMime: 'image/webp' };
    }
    const jpg = canvas.toDataURL('image/jpeg', 0.6);
    return { thumbBase64: jpg.split(',')[1] || '', thumbMime: 'image/jpeg' };
  } catch {
    return { thumbBase64: '', thumbMime: 'image/jpeg' };
  }
}

export interface PreparedVideoResult {
  mime: string;
  base64: string;
  thumbBase64: string;
  thumbMime: string;
  width: number;
  height: number;
  durationSec: number;
}

/**
 * Validates a video file, extracts a poster thumbnail & duration, and if the file
 * exceeds APP_LIMITS.maxRawMediaBytes, compresses it client-side (capped to ~15s)
 * via canvas + MediaRecorder so the E2EE payload fits safely in Firestore.
 */
export async function prepareVideoForE2ee(
  file: File,
  onProgress?: (percent: number, stageLabel: string) => void,
): Promise<PreparedVideoResult> {
  if (!isAllowedVideoFile(file)) {
    throw new Error('يرجى اختيار فيديو بصيغة MP4 أو WebM أو MOV.');
  }
  if (file.size > 60 * 1024 * 1024) {
    throw new Error('حجم الفيديو كبير جداً (الحد الأقصى قبل الضغط 60 ميجابايت).');
  }

  onProgress?.(10, 'جارٍ قراءة الفيديو...');

  const objectUrl = URL.createObjectURL(file);
  const video = document.createElement('video');
  video.muted = true;
  video.playsInline = true;
  video.preload = 'metadata';
  video.src = objectUrl;

  try {
    await new Promise<void>((resolve, reject) => {
      const timeout = window.setTimeout(() => reject(new Error('انتهت مهلة قراءة الفيديو.')), 12000);
      video.onloadedmetadata = () => {
        window.clearTimeout(timeout);
        resolve();
      };
      video.onerror = () => {
        window.clearTimeout(timeout);
        reject(new Error('تعذر قراءة ملف الفيديو.'));
      };
    });

    const width = video.videoWidth || 320;
    const height = video.videoHeight || 240;
    const rawDuration = Number.isFinite(video.duration) && video.duration > 0 ? video.duration : 1;

    // Seek briefly for a real poster frame
    const seekTarget = Math.min(0.25, Math.max(0, rawDuration * 0.1));
    if (seekTarget > 0) {
      await new Promise<void>((resolve) => {
        const timer = window.setTimeout(resolve, 1500);
        video.onseeked = () => {
          window.clearTimeout(timer);
          resolve();
        };
        try {
          video.currentTime = seekTarget;
        } catch {
          window.clearTimeout(timer);
          resolve();
        }
      });
    }

    const { thumbBase64, thumbMime } = captureVideoFrameBase64(video, 320);

    // Reserve headroom for thumbnail base64 & JSON wrapper
    const maxVideoBytes = Math.max(200000, APP_LIMITS.maxRawMediaBytes - Math.ceil(thumbBase64.length * 0.8));

    if (file.size <= maxVideoBytes) {
      onProgress?.(85, 'جارٍ تجهيز التشفير...');
      const base64 = await blobToBase64(file);
      onProgress?.(100, 'جاهز');
      return {
        mime: file.type || 'video/mp4',
        base64,
        thumbBase64,
        thumbMime,
        width,
        height,
        durationSec: Math.max(1, Math.round(rawDuration)),
      };
    }

    // Attempt real client-side compression via MediaRecorder + canvas stream
    const mimeType = pickSupportedVideoMimeType();
    if (!mimeType || typeof MediaRecorder === 'undefined') {
      throw new Error('حجم الفيديو أكبر من الحد المسموح (450 كيلوبايت) والمتصفح لا يدعم ضغطه تلقائياً.');
    }

    const targetDuration = Math.min(rawDuration, 14);
    const maxDim = rawDuration > 8 ? 280 : 340;
    const scale = Math.min(1, maxDim / Math.max(width, height));
    const outW = Math.max(2, Math.round((width * scale) / 2) * 2);
    const outH = Math.max(2, Math.round((height * scale) / 2) * 2);

    const canvas = document.createElement('canvas');
    canvas.width = outW;
    canvas.height = outH;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      throw new Error('تعذر تهيئة ضاغط الفيديو.');
    }

    // Target bitrate strictly scaled to duration so final blob stays <= maxVideoBytes
    const targetBitrate = Math.max(
      70000,
      Math.min(220000, Math.floor((maxVideoBytes * 8 * 0.72) / targetDuration)),
    );

    const canvasStream = canvas.captureStream(12);
    const recorder = new MediaRecorder(canvasStream, {
      mimeType,
      videoBitsPerSecond: targetBitrate,
    });
    const chunks: Blob[] = [];
    recorder.ondataavailable = (ev) => {
      if (ev.data && ev.data.size > 0) chunks.push(ev.data);
    };

    onProgress?.(20, 'جارٍ ضغط الفيديو للإرسال المشفّر...');

    const donePromise = new Promise<Blob>((resolve, reject) => {
      recorder.onstop = () => {
        if (chunks.length === 0) reject(new Error('تعذر ضغط الفيديو.'));
        else resolve(new Blob(chunks, { type: recorder.mimeType || mimeType }));
      };
      recorder.onerror = () => reject(new Error('حدث خطأ أثناء ضغط الفيديو.'));
    });

    video.currentTime = 0;
    video.muted = true;
    await new Promise<void>((resolve) => {
      const timer = window.setTimeout(resolve, 1000);
      video.onseeked = () => {
        window.clearTimeout(timer);
        resolve();
      };
    });

    recorder.start(250);
    await video.play();

    let rafId = 0;
    const startWall = performance.now();
    const renderLoop = () => {
      ctx.drawImage(video, 0, 0, outW, outH);
      const elapsedSec = Math.max(video.currentTime, (performance.now() - startWall) / 1000);
      const pct = Math.min(92, Math.round(20 + (elapsedSec / targetDuration) * 72));
      onProgress?.(pct, `جارٍ ضغط الفيديو (${Math.min(Math.round(elapsedSec), Math.round(targetDuration))}ث)...`);

      if (video.ended || elapsedSec >= targetDuration) {
        video.pause();
        if (recorder.state !== 'inactive') recorder.stop();
        return;
      }
      rafId = requestAnimationFrame(renderLoop);
    };
    rafId = requestAnimationFrame(renderLoop);

    const compressedBlob = await donePromise;
    cancelAnimationFrame(rafId);

    if (compressedBlob.size > maxVideoBytes) {
      throw new Error('المقطع طويل أو عالي الحركة ولا يمكن ضغطه دون فقدان الجودة. جرّب مقطعاً أقصر (5 إلى 12 ثانية).');
    }

    onProgress?.(95, 'جارٍ التشفير...');
    const base64 = await blobToBase64(compressedBlob);
    onProgress?.(100, 'جاهز');

    return {
      mime: compressedBlob.type || 'video/webm',
      base64,
      thumbBase64,
      thumbMime,
      width: outW,
      height: outH,
      durationSec: Math.max(1, Math.round(targetDuration)),
    };
  } finally {
    video.pause();
    video.src = '';
    URL.revokeObjectURL(objectUrl);
  }
}
