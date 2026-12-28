import React, { useEffect, useRef, useState } from 'react';
import {
  ArrowRight,
  Bell,
  Camera,
  Check,
  ChevronLeft,
  Copy,
  Database,
  Eye,
  EyeOff,
  Globe,
  Info,
  KeyRound,
  Laptop,
  Lock,
  LogOut,
  MessageSquare,
  Moon,
  Palette,
  Phone,
  Shield,
  ShieldCheck,
  Sun,
  Trash2,
  X,
} from 'lucide-react';
import { isValidSecretExpression, normalizeSecretExpression } from '../crypto/e2ee';
import {
  clearAllSavedContacts,
  clearCalcHistory,
  clearLocalPhoneMap,
  DEFAULT_UI_SETTINGS,
  readGlobalWallpaper,
  readLocalStorageStats,
  writeGlobalWallpaper,
} from '../services/localPrefs';
import {
  clearTempCacheForAccount,
  getAccountStorageUsage,
  getStorageBackendLabel,
  saveLocalAsset,
} from '../services/mediaStore';
import type { AccountStorageUsage } from '../services/localStorageTypes';
import { formatFileSize } from '../utils/media';
import { WallpaperPickerModal } from './WallpaperPickerModal';
import {
  deleteDeviceSession,
  revokeDeviceSession,
  subscribeDeviceSessions,
} from '../services/firestoreService';
import { compressAvatarDataUrl } from '../utils/media';
import {
  getNotificationPermission,
  requestBrowserNotificationPermission,
  supportsBrowserNotifications,
} from '../utils/notifications';
import {
  getPushCapabilityStatus,
  registerWebPushDevice,
  unregisterPushDevice,
  type PushCapabilityStatus,
} from '../services/pushNotificationService';
import {
  isCapacitorAndroid,
  openNativeAppSettings,
  type NativePermissionState,
} from '../services/nativeAndroidBridge';
import {
  getNativePushPermissionState,
  registerNativeAndroidPush,
  unregisterNativeAndroidPush,
} from '../services/nativePushService';
import { PermissionRationaleModal } from './PermissionRationaleModal';
import { formatPhoneDisplay } from '../utils/phone';
import {
  APP_LIMITS,
  type AppUiSettings,
  type ChatFontSize,
  type DeviceSessionDoc,
  type LocalIdentity,
  type LocalStorageStats,
  type PrivacyVisibility,
  type ProfilePrivacySettings,
  type UnlockTrigger,
} from '../types/appTypes';

type SettingsPage =
  | 'menu'
  | 'profile'
  | 'privacy'
  | 'passcode'
  | 'devices'
  | 'chats'
  | 'calls'
  | 'storage'
  | 'about';

interface VaultSettingsModalProps {
  identity: LocalIdentity | null;
  keyFingerprint: string | null;
  bio: string;
  avatarDataUrl: string;
  privacySettings: ProfilePrivacySettings;
  currentSessionId: string;
  triggerMode: UnlockTrigger;
  autoLockMinutes: number;
  uiSettings: AppUiSettings;
  busy: boolean;
  onClose: () => void;
  onLockNow: () => void;
  onChangeSecretCode: (currentCode: string, newCode: string) => Promise<void>;
  onUpdatePreferences: (triggerMode: UnlockTrigger, autoLockMinutes: number) => Promise<void>;
  onUpdateUiSettings: (patch: Partial<AppUiSettings>) => void;
  onUpdateDisplayName: (newName: string) => Promise<void>;
  onUpdateProfileDetails: (updates: {
    bio?: string;
    avatarDataUrl?: string;
    privacySettings?: ProfilePrivacySettings;
  }) => Promise<void>;
  onLocalContactsCleared: () => void;
  onSwitchNumber: () => void;
  onRegisterBackHandler?: (handler: (() => boolean) | null) => void;
}

const OP_CHIPS = ['÷', '×', '−', '+'];
const AUTO_LOCK_OPTIONS = [
  { value: 0, label: 'معطّل' },
  { value: 1, label: 'دقيقة واحدة' },
  { value: 5, label: '5 دقائق' },
  { value: 15, label: '15 دقيقة' },
  { value: 30, label: '30 دقيقة' },
];

const FONT_SIZE_OPTIONS: Array<{ value: ChatFontSize; label: string; sampleClass: string }> = [
  { value: 'sm', label: 'صغير', sampleClass: 'text-[13px]' },
  { value: 'md', label: 'متوسط', sampleClass: 'text-sm' },
  { value: 'lg', label: 'كبير', sampleClass: 'text-[15.5px]' },
];

const PAGE_TITLES: Record<SettingsPage, string> = {
  menu: 'الإعدادات',
  profile: 'الحساب والملف الشخصي',
  privacy: 'الخصوصية والأمان',
  passcode: 'تغيير الكود السري',
  devices: 'الأجهزة والجلسات',
  chats: 'المحادثات والمظهر',
  calls: 'الإشعارات والمكالمات',
  storage: 'التخزين والبيانات',
  about: 'حول التطبيق والأمان',
};

const VISIBILITY_OPTIONS: Array<{ value: PrivacyVisibility; label: string }> = [
  { value: 'everyone', label: 'الجميع' },
  { value: 'contacts', label: 'جهات الاتصال' },
  { value: 'nobody', label: 'لا أحد' },
];

interface SwitchRowProps {
  icon: React.ReactNode;
  iconBg?: string;
  title: string;
  description?: string;
  checked: boolean;
  onChange: (next: boolean) => void;
}

const SwitchRow: React.FC<SwitchRowProps> = ({
  icon,
  iconBg = 'bg-[var(--wa-hover)] text-[var(--wa-text)]',
  title,
  description,
  checked,
  onChange,
}) => (
  <button
    type="button"
    role="switch"
    aria-checked={checked}
    onClick={() => onChange(!checked)}
    className="flex w-full items-center gap-3 px-4 py-3.5 text-right transition-colors hover:bg-[var(--wa-hover)]"
  >
    <div className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-xl ${iconBg}`}>
      {icon}
    </div>
    <div className="min-w-0 flex-1">
      <div className="text-[13.5px] font-medium text-[var(--wa-text)]">{title}</div>
      {description && (
        <div className="mt-0.5 text-[11.5px] leading-snug text-[var(--wa-text-sec)]">{description}</div>
      )}
    </div>
    <span
      dir="ltr"
      aria-hidden="true"
      className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full p-0.5 transition-colors duration-200 ${
        checked ? 'bg-[var(--wa-accent)]' : 'bg-[var(--wa-text-muted)]/40'
      }`}
    >
      <span
        className={`h-5 w-5 rounded-full bg-white shadow-sm transition-transform duration-200 ${
          checked ? 'translate-x-5' : 'translate-x-0'
        }`}
      />
    </span>
  </button>
);

interface NavRowProps {
  icon: React.ReactNode;
  iconBg: string;
  title: string;
  description: string;
  onClick: () => void;
}

const NavRow: React.FC<NavRowProps> = ({ icon, iconBg, title, description, onClick }) => (
  <button
    type="button"
    onClick={onClick}
    className="flex w-full items-center gap-3 px-4 py-3.5 text-right transition-colors hover:bg-[var(--wa-hover)]"
  >
    <div className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-xl ${iconBg}`}>
      {icon}
    </div>
    <div className="min-w-0 flex-1">
      <div className="text-[14px] font-medium text-[var(--wa-text)]">{title}</div>
      <div className="mt-0.5 truncate text-[11.5px] text-[var(--wa-text-sec)]">{description}</div>
    </div>
    <ChevronLeft className="h-4 w-4 shrink-0 text-[var(--wa-text-muted)]" />
  </button>
);

export const VaultSettingsModal: React.FC<VaultSettingsModalProps> = ({
  identity,
  keyFingerprint,
  bio,
  avatarDataUrl,
  privacySettings,
  currentSessionId,
  triggerMode,
  autoLockMinutes,
  uiSettings,
  busy,
  onClose,
  onLockNow,
  onChangeSecretCode,
  onUpdatePreferences,
  onUpdateUiSettings,
  onUpdateDisplayName,
  onUpdateProfileDetails,
  onLocalContactsCleared,
  onSwitchNumber,
  onRegisterBackHandler,
}) => {
  const [page, setPage] = useState<SettingsPage>('menu');
  const [currentCode, setCurrentCode] = useState('');
  const [newCode, setNewCode] = useState('');
  const [confirmCode, setConfirmCode] = useState('');
  const [displayName, setDisplayName] = useState(identity?.displayName ?? '');
  const [bioDraft, setBioDraft] = useState(bio);
  const [sessions, setSessions] = useState<DeviceSessionDoc[]>([]);
  const [uploadingAvatar, setUploadingAvatar] = useState(false);
  const [notifPermission, setNotifPermission] = useState<NotificationPermission | 'unsupported'>(() =>
    getNotificationPermission(),
  );
  const [nativeNotifPerm, setNativeNotifPerm] = useState<NativePermissionState>('prompt');
  const [notifRationale, setNotifRationale] = useState<null | {
    permanentlyDenied: boolean;
    mode: 'toggle' | 'fcm';
  }>(null);
  const [pushStatus, setPushStatus] = useState<PushCapabilityStatus | null>(null);
  const [pushBusy, setPushBusy] = useState(false);
  const [pushNotice, setPushNotice] = useState<{ ok: boolean; text: string } | null>(null);
  const avatarInputRef = useRef<HTMLInputElement | null>(null);
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const [copiedPhone, setCopiedPhone] = useState(false);
  const [copiedFp, setCopiedFp] = useState(false);
  const [revealPhoneInProfile, setRevealPhoneInProfile] = useState(!uiSettings.hidePhoneInList);
  const [confirmSwitch, setConfirmSwitch] = useState(false);
  const [confirmClearTarget, setConfirmClearTarget] = useState<
    null | 'history' | 'contacts' | 'all'
  >(null);
  const [stats, setStats] = useState<LocalStorageStats>(() => readLocalStorageStats());
  const [storageUsage, setStorageUsage] = useState<AccountStorageUsage | null>(null);
  const [cleaningCache, setCleaningCache] = useState(false);
  const [wallpaperOpen, setWallpaperOpen] = useState(false);

  const feedbackTimerRef = useRef<number | null>(null);

  const hasTurnConfigured = Boolean(
    (import.meta.env.VITE_TURN_URL as string | undefined)?.trim() &&
      (import.meta.env.VITE_TURN_USERNAME as string | undefined)?.trim() &&
      (import.meta.env.VITE_TURN_CREDENTIAL as string | undefined)?.trim(),
  );

  useEffect(() => {
    setDisplayName(identity?.displayName ?? '');
  }, [identity?.displayName]);

  useEffect(() => {
    setBioDraft(bio);
  }, [bio]);

  useEffect(() => {
    if (page === 'storage') {
      setStats(readLocalStorageStats());
      if (identity?.phoneHash) {
        void getAccountStorageUsage(identity.phoneHash).then(setStorageUsage);
      } else {
        setStorageUsage(null);
      }
    }
    if (page === 'devices' && identity?.phoneHash) {
      return subscribeDeviceSessions(identity.phoneHash, setSessions);
    }
    if (page === 'calls') {
      void getPushCapabilityStatus(identity?.phoneHash).then(setPushStatus);
      if (isCapacitorAndroid()) {
        void getNativePushPermissionState().then(setNativeNotifPerm);
      }
    }
    return undefined;
  }, [page, identity?.phoneHash, notifPermission]);

  useEffect(() => {
    if (!onRegisterBackHandler) return undefined;
    const handleBack = () => {
      if (notifRationale) {
        setNotifRationale(null);
        return true;
      }
      if (wallpaperOpen) {
        setWallpaperOpen(false);
        return true;
      }
      if (confirmClearTarget) {
        setConfirmClearTarget(null);
        return true;
      }
      if (confirmSwitch) {
        setConfirmSwitch(false);
        return true;
      }
      if (page !== 'menu') {
        setPage('menu');
        return true;
      }
      onClose();
      return true;
    };
    onRegisterBackHandler(handleBack);
    return () => onRegisterBackHandler(null);
  }, [confirmClearTarget, confirmSwitch, notifRationale, onClose, onRegisterBackHandler, page, wallpaperOpen]);

  useEffect(() => {
    return () => {
      if (feedbackTimerRef.current !== null) window.clearTimeout(feedbackTimerRef.current);
    };
  }, []);

  const showToast = (type: 'ok' | 'err', text: string) => {
    if (feedbackTimerRef.current !== null) window.clearTimeout(feedbackTimerRef.current);
    setFeedback({ type, text });
    if (type === 'ok') {
      feedbackTimerRef.current = window.setTimeout(() => setFeedback(null), 2400);
    }
  };

  const navigateTo = (target: SettingsPage) => {
    setPage(target);
    setFeedback(null);
    setConfirmSwitch(false);
    setConfirmClearTarget(null);
  };

  const handleBack = () => {
    if (page === 'passcode' || page === 'devices') {
      navigateTo('privacy');
    } else {
      navigateTo('menu');
    }
  };

  const appendOp = (op: string, field: 'current' | 'new' | 'confirm') => {
    if (field === 'current') setCurrentCode((v) => v + op);
    else if (field === 'new') setNewCode((v) => v + op);
    else setConfirmCode((v) => v + op);
  };

  const handleCopyText = async (value: string, target: 'phone' | 'fp') => {
    try {
      await navigator.clipboard.writeText(value);
      if (target === 'phone') {
        setCopiedPhone(true);
        window.setTimeout(() => setCopiedPhone(false), 1800);
      } else {
        setCopiedFp(true);
        window.setTimeout(() => setCopiedFp(false), 1800);
      }
    } catch {
      // Ignore clipboard failures
    }
  };

  const handleInstantUiChange = (patch: Partial<AppUiSettings>, label?: string) => {
    onUpdateUiSettings(patch);
    if (label) showToast('ok', label);
  };

  const handleTriggerChange = async (nextTrigger: UnlockTrigger) => {
    if (nextTrigger === triggerMode) return;
    try {
      await onUpdatePreferences(nextTrigger, autoLockMinutes);
      showToast('ok', 'تم تحديث آلية الفتح.');
    } catch (err) {
      showToast('err', err instanceof Error ? err.message : 'تعذر حفظ آلية الفتح.');
    }
  };

  const handleAutoLockChange = async (nextMinutes: number) => {
    if (nextMinutes === autoLockMinutes) return;
    try {
      await onUpdatePreferences(triggerMode, nextMinutes);
      showToast('ok', 'تم تحديث مدة القفل التلقائي.');
    } catch (err) {
      showToast('err', err instanceof Error ? err.message : 'تعذر حفظ مدة القفل.');
    }
  };

  const submitCodeChange = async (e: React.FormEvent) => {
    e.preventDefault();
    setFeedback(null);
    if (!currentCode.trim()) {
      showToast('err', 'يرجى إدخال الكود السري الحالي.');
      return;
    }
    if (!isValidSecretExpression(newCode)) {
      showToast('err', 'الكود الجديد يجب أن يتكون من 3 إلى 32 رمزاً (أرقام أو + − × ÷ . %)');
      return;
    }
    if (normalizeSecretExpression(newCode) !== normalizeSecretExpression(confirmCode)) {
      showToast('err', 'الكود الجديد وتأكيده غير متطابقين.');
      return;
    }
    try {
      await onChangeSecretCode(currentCode, newCode);
      setCurrentCode('');
      setNewCode('');
      setConfirmCode('');
      showToast('ok', 'تم تحديث الكود السري بنجاح.');
    } catch (err) {
      showToast('err', err instanceof Error ? err.message : 'تعذر تغيير الكود السري.');
    }
  };

  const submitDisplayName = async (e: React.FormEvent) => {
    e.preventDefault();
    const clean = displayName.trim();
    if (!clean) {
      showToast('err', 'اسم العرض لا يمكن أن يكون فارغاً.');
      return;
    }
    try {
      await onUpdateDisplayName(clean);
      showToast('ok', 'تم تحديث اسم العرض بنجاح.');
    } catch (err) {
      showToast('err', err instanceof Error ? err.message : 'تعذر تحديث الاسم.');
    }
  };

  const submitBio = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await onUpdateProfileDetails({ bio: bioDraft.trim().slice(0, APP_LIMITS.maxBioLength) });
      showToast('ok', 'تم حفظ النبذة الشخصية.');
    } catch (err) {
      showToast('err', err instanceof Error ? err.message : 'تعذر حفظ النبذة.');
    }
  };

  const handleAvatarSelected = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setUploadingAvatar(true);
    try {
      const dataUrl = await compressAvatarDataUrl(file);
      await onUpdateProfileDetails({ avatarDataUrl: dataUrl });
      showToast('ok', 'تم تحديث الصورة الشخصية.');
    } catch (err) {
      showToast('err', err instanceof Error ? err.message : 'تعذر رفع الصورة الشخصية.');
    } finally {
      setUploadingAvatar(false);
      if (avatarInputRef.current) avatarInputRef.current.value = '';
    }
  };

  const handleRemoveAvatar = async () => {
    try {
      await onUpdateProfileDetails({ avatarDataUrl: '' });
      showToast('ok', 'تمت إزالة الصورة الشخصية.');
    } catch (err) {
      showToast('err', err instanceof Error ? err.message : 'تعذر إزالة الصورة.');
    }
  };

  const handlePrivacyFieldChange = async (
    field: keyof ProfilePrivacySettings,
    value: PrivacyVisibility,
  ) => {
    try {
      await onUpdateProfileDetails({
        privacySettings: { ...privacySettings, [field]: value },
      });
      showToast('ok', 'تم تحديث إعداد الخصوصية.');
    } catch (err) {
      showToast('err', err instanceof Error ? err.message : 'تعذر تحديث الخصوصية.');
    }
  };

  const handleToggleBrowserNotifications = async (next: boolean) => {
    if (!next) {
      handleInstantUiChange({ browserNotifications: false }, 'تم إيقاف الإشعارات.');
      return;
    }
    if (isCapacitorAndroid()) {
      const state = await getNativePushPermissionState();
      setNativeNotifPerm(state);
      if (state === 'granted') {
        handleInstantUiChange({ browserNotifications: true }, 'تم تفعيل الإشعارات.');
        return;
      }
      setNotifRationale({
        permanentlyDenied: state === 'permanently_denied',
        mode: 'toggle',
      });
      return;
    }
    if (!supportsBrowserNotifications()) {
      showToast('err', 'المتصفح الحالي لا يدعم الإشعارات.');
      return;
    }
    const perm = await requestBrowserNotificationPermission();
    setNotifPermission(perm);
    if (perm === 'granted') {
      handleInstantUiChange({ browserNotifications: true }, 'تم تفعيل إشعارات المتصفح.');
    } else {
      handleInstantUiChange({ browserNotifications: false });
      showToast('err', 'لم يتم منح إذن الإشعارات في المتصفح.');
    }
  };

  const executeNativePushEnable = async (mode: 'toggle' | 'fcm') => {
    if (!identity?.phoneHash || pushBusy) return;
    setPushBusy(true);
    setPushNotice(null);
    try {
      const result = await registerNativeAndroidPush({ phoneHash: identity.phoneHash });
      if (result.permissionState) setNativeNotifPerm(result.permissionState);
      if (result.permissionState === 'granted') {
        handleInstantUiChange({ browserNotifications: true });
        if (mode === 'toggle') {
          showToast('ok', 'تم تفعيل الإشعارات.');
        }
      } else if (result.permissionState === 'denied' || result.permissionState === 'permanently_denied') {
        handleInstantUiChange({ browserNotifications: false });
      }
      setPushNotice({ ok: result.ok, text: result.message });
      const updated = await getPushCapabilityStatus(identity.phoneHash);
      setPushStatus(updated);
    } finally {
      setPushBusy(false);
    }
  };

  const handleEnableExternalPush = async () => {
    if (!identity?.phoneHash || pushBusy) return;
    if (isCapacitorAndroid()) {
      const state = await getNativePushPermissionState();
      setNativeNotifPerm(state);
      if (state === 'granted') {
        await executeNativePushEnable('fcm');
        return;
      }
      setNotifRationale({
        permanentlyDenied: state === 'permanently_denied',
        mode: 'fcm',
      });
      return;
    }
    setPushBusy(true);
    setPushNotice(null);
    try {
      const perm = await requestBrowserNotificationPermission();
      setNotifPermission(perm);
      if (perm !== 'granted') {
        const msg = 'يجب منح إذن الإشعارات يدوياً قبل تفعيل إشعارات الدفع الخارجية (FCM).';
        setPushNotice({ ok: false, text: msg });
        return;
      }
      handleInstantUiChange({ browserNotifications: true });
      const result = await registerWebPushDevice({ phoneHash: identity.phoneHash });
      setPushNotice({ ok: result.ok, text: result.message });
      const updated = await getPushCapabilityStatus(identity.phoneHash);
      setPushStatus(updated);
    } finally {
      setPushBusy(false);
    }
  };

  const handleDisableExternalPush = async () => {
    if (!identity?.phoneHash || pushBusy) return;
    setPushBusy(true);
    setPushNotice(null);
    try {
      if (isCapacitorAndroid()) {
        await unregisterNativeAndroidPush();
        await unregisterPushDevice(identity.phoneHash, 'android-fcm');
      } else {
        await unregisterPushDevice(identity.phoneHash, 'web');
      }
      setPushNotice({ ok: true, text: 'تم إلغاء تسجيل هذا الجهاز من إشعارات الدفع الخارجية.' });
      const updated = await getPushCapabilityStatus(identity.phoneHash);
      setPushStatus(updated);
    } finally {
      setPushBusy(false);
    }
  };

  const handleExecuteClear = (target: 'history' | 'contacts' | 'all') => {
    if (target === 'history') {
      clearCalcHistory();
      showToast('ok', 'تم مسح سجل الآلة الحاسبة.');
    } else if (target === 'contacts') {
      clearAllSavedContacts(identity?.phoneHash);
      onLocalContactsCleared();
      showToast('ok', 'تم مسح جهات الاتصال المحفوظة محلياً.');
    } else {
      clearCalcHistory();
      clearAllSavedContacts(identity?.phoneHash);
      clearLocalPhoneMap(identity?.phoneHash);
      onLocalContactsCleared();
      onUpdateUiSettings(DEFAULT_UI_SETTINGS);
      showToast('ok', 'تم مسح البيانات المحلية وإعادة ضبط التفضيلات.');
    }
    setConfirmClearTarget(null);
    setStats(readLocalStorageStats(identity?.phoneHash));
    if (identity?.phoneHash) {
      void getAccountStorageUsage(identity.phoneHash).then(setStorageUsage);
    }
  };

  const handleCleanTempCache = async () => {
    if (!identity?.phoneHash || cleaningCache) return;
    setCleaningCache(true);
    try {
      const { removedCount, freedBytes } = await clearTempCacheForAccount(identity.phoneHash);
      const next = await getAccountStorageUsage(identity.phoneHash);
      setStorageUsage(next);
      showToast(
        'ok',
        removedCount > 0
          ? `تم تنظيف ${removedCount} ملفاً مؤقتاً (${formatFileSize(freedBytes) || '0 B'}) دون حذف أي محادثات أو وسائط دائمة.`
          : 'لا توجد ملفات مؤقتة تحتاج إلى تنظيف — جميع محادثاتك ووسائطك الدائمة محفوظة.',
      );
    } catch {
      showToast('err', 'تعذر تنظيف الملفات المؤقتة.');
    } finally {
      setCleaningCache(false);
    }
  };

  const previewFontClass =
    FONT_SIZE_OPTIONS.find((opt) => opt.value === uiSettings.fontSize)?.sampleClass ?? 'text-sm';

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-black/75 backdrop-blur-sm sm:items-center sm:p-4 animate-view-in"
      onClick={onClose}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="flex h-dvh w-full flex-col overflow-hidden bg-[var(--wa-header)] sm:h-[640px] sm:max-h-[90dvh] sm:max-w-[460px] sm:rounded-2xl sm:border sm:border-[var(--wa-border)] sm:shadow-2xl sm:shadow-black/70"
      >
        {/* Top bar */}
        <header className="flex shrink-0 items-center justify-between border-b border-[var(--wa-border)] bg-[var(--wa-sidebar)] px-3 py-3">
          <div className="flex min-w-0 items-center gap-1.5">
            {page !== 'menu' && (
              <button
                type="button"
                onClick={handleBack}
                aria-label="رجوع"
                className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl text-[var(--wa-text)] transition-colors hover:bg-[var(--wa-hover)] hover:text-[var(--wa-text)]"
              >
                <ArrowRight className="h-[18px] w-[18px]" />
              </button>
            )}
            <h2 className="truncate px-1 text-[15px] font-semibold text-[var(--wa-text)]">
              {PAGE_TITLES[page]}
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="إغلاق الإعدادات"
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl text-[var(--wa-text-sec)] transition-colors hover:bg-[var(--wa-hover)] hover:text-[var(--wa-text)]"
          >
            <X className="h-[18px] w-[18px]" />
          </button>
        </header>

        {/* Scrollable body */}
        <div className="flex-1 overflow-y-auto px-4 py-4">
          {feedback && (
            <div
              className={`mb-3.5 flex items-center gap-2 rounded-xl border px-3.5 py-2.5 text-xs leading-relaxed ${
                feedback.type === 'ok'
                  ? 'border-[var(--wa-accent)]/35 bg-[var(--wa-accent)]/10 text-[var(--wa-accent-text)]'
                  : 'border-[var(--wa-accent)]/40 bg-[var(--wa-accent)]/10 text-[var(--wa-danger)]'
              }`}
            >
              {feedback.type === 'ok' ? (
                <Check className="h-3.5 w-3.5 shrink-0 text-[var(--wa-accent-text)]" />
              ) : (
                <Info className="h-3.5 w-3.5 shrink-0 text-[var(--wa-accent-text)]" />
              )}
              <span>{feedback.text}</span>
            </div>
          )}

          {/* MAIN MENU */}
          {page === 'menu' && (
            <div className="space-y-4">
              {/* Profile summary card */}
              <button
                type="button"
                onClick={() => navigateTo('profile')}
                className="flex w-full items-center gap-3.5 rounded-2xl border border-[var(--wa-border)] bg-[var(--wa-sidebar)] p-4 text-right transition-colors hover:bg-[#1B1F25]"
              >
                {avatarDataUrl ? (
                  <img
                    src={avatarDataUrl}
                    alt={identity?.displayName || 'avatar'}
                    className="h-13 w-13 shrink-0 rounded-full border border-[var(--wa-border)] object-cover"
                  />
                ) : (
                  <div className="flex h-13 w-13 shrink-0 items-center justify-center rounded-full bg-[var(--wa-accent-soft)] text-lg font-semibold text-[var(--wa-accent-text)]">
                    {identity ? identity.displayName.slice(0, 1) : <Phone className="h-5 w-5" />}
                  </div>
                )}
                <div className="min-w-0 flex-1">
                  <div className="truncate text-[15px] font-semibold text-[var(--wa-text)]">
                    {identity ? identity.displayName : 'لم يتم تفعيل رقم بعد'}
                  </div>
                  <div className="mt-0.5 flex items-center gap-1.5 text-xs text-[var(--wa-text-sec)]">
                    {identity ? (
                      <>
                        <span dir="ltr" className="truncate font-mono tabular-nums">
                          {uiSettings.hidePhoneInList
                            ? 'رقم مخفي للخصوصية'
                            : formatPhoneDisplay(identity.phoneNumber)}
                        </span>
                        <span aria-hidden="true">·</span>
                        <span className="shrink-0 text-[var(--wa-accent-text)]">مشفّر</span>
                      </>
                    ) : (
                      <span>اضغط هنا لعرض حالة الحساب</span>
                    )}
                  </div>
                </div>
                <ChevronLeft className="h-4 w-4 shrink-0 text-[var(--wa-text-muted)]" />
              </button>

              {/* Group 1: Privacy, Chats, Calls */}
              <div className="divide-y divide-[var(--wa-border)] overflow-hidden rounded-2xl border border-[var(--wa-border)] bg-[var(--wa-sidebar)]">
                <NavRow
                  icon={<Shield className="h-[18px] w-[18px]" />}
                  iconBg="bg-[var(--wa-accent)]/15 text-[var(--wa-accent-text)]"
                  title="الخصوصية والأمان"
                  description="الكود السري، القفل التلقائي، مؤشرات القراءة"
                  onClick={() => navigateTo('privacy')}
                />
                <NavRow
                  icon={<MessageSquare className="h-[18px] w-[18px]" />}
                  iconBg="bg-[var(--wa-accent)]/15 text-[var(--wa-accent-text)]"
                  title="المحادثات والمظهر"
                  description="حجم الخط، الإرسال بزر Enter، نقاء الفقاعات"
                  onClick={() => navigateTo('chats')}
                />
                <NavRow
                  icon={<Bell className="h-[18px] w-[18px]" />}
                  iconBg="bg-[#3B82F6]/15 text-[#7FB0FA]"
                  title="الإشعارات والمكالمات"
                  description="أصوات الرنين والتنبيهات، رقم الأمان"
                  onClick={() => navigateTo('calls')}
                />
              </div>

              {/* Group 2: Storage, About */}
              <div className="divide-y divide-[var(--wa-border)] overflow-hidden rounded-2xl border border-[var(--wa-border)] bg-[var(--wa-sidebar)]">
                <NavRow
                  icon={<Database className="h-[18px] w-[18px]" />}
                  iconBg="bg-white/[0.07] text-[var(--wa-text)]"
                  title="التخزين والبيانات"
                  description="سجل الآلة الحاسبة وجهات الاتصال المحلية"
                  onClick={() => navigateTo('storage')}
                />
                <NavRow
                  icon={<Info className="h-[18px] w-[18px]" />}
                  iconBg="bg-white/[0.07] text-[var(--wa-text)]"
                  title="حول التطبيق والأمان"
                  description="تشفير ECDH P-256 و AES-GCM-256"
                  onClick={() => navigateTo('about')}
                />
              </div>

              {/* Quick lock row */}
              <button
                type="button"
                onClick={onLockNow}
                className="flex w-full items-center justify-center gap-2 rounded-2xl border border-[var(--wa-border)] bg-[var(--wa-sidebar)] px-4 py-3.5 text-[13.5px] font-medium text-[var(--wa-accent-text)] transition-colors hover:bg-[#1E1A18]"
              >
                <Lock className="h-4 w-4" />
                <span>قفل الخزنة والعودة للآلة الحاسبة</span>
              </button>
            </div>
          )}

          {/* PROFILE */}
          {page === 'profile' && (
            <div className="space-y-4">
              {identity ? (
                <>
                  <div className="flex flex-col items-center rounded-2xl border border-[var(--wa-border)] bg-[var(--wa-sidebar)] px-5 py-6 text-center">
                    <input
                      ref={avatarInputRef}
                      type="file"
                      accept="image/jpeg,image/png,image/webp"
                      onChange={(e) => void handleAvatarSelected(e)}
                      className="hidden"
                    />
                    <div className="relative">
                      {avatarDataUrl ? (
                        <img
                          src={avatarDataUrl}
                          alt={identity.displayName}
                          className="h-20 w-20 rounded-full border border-[var(--wa-border)] object-cover"
                        />
                      ) : (
                        <div className="flex h-20 w-20 items-center justify-center rounded-full bg-[var(--wa-accent-soft)] text-2xl font-semibold text-[var(--wa-accent-text)]">
                          {identity.displayName.slice(0, 1)}
                        </div>
                      )}
                      <button
                        type="button"
                        disabled={uploadingAvatar}
                        onClick={() => avatarInputRef.current?.click()}
                        aria-label="تغيير الصورة الشخصية"
                        className="absolute bottom-0 left-0 flex h-8 w-8 items-center justify-center rounded-full border border-[#16191E] bg-[var(--wa-accent)] text-white shadow hover:bg-[var(--wa-accent-hover)] disabled:opacity-50"
                      >
                        <Camera className="h-4 w-4" />
                      </button>
                    </div>
                    <div className="mt-3 text-base font-semibold text-[var(--wa-text)]">
                      {identity.displayName}
                    </div>
                    <div className="mt-1 flex items-center gap-1.5 text-xs text-[var(--wa-accent-text)]">
                      <ShieldCheck className="h-3.5 w-3.5" />
                      <span>هوية مشفّرة بدون حساب خارجي</span>
                    </div>
                    {avatarDataUrl && (
                      <button
                        type="button"
                        onClick={() => void handleRemoveAvatar()}
                        className="mt-2.5 text-[11px] text-[var(--wa-danger)] hover:underline"
                      >
                        إزالة الصورة الشخصية
                      </button>
                    )}
                  </div>

                  {/* Display name */}
                  <form
                    onSubmit={(e) => void submitDisplayName(e)}
                    className="rounded-2xl border border-[var(--wa-border)] bg-[var(--wa-sidebar)] p-4"
                  >
                    <label
                      htmlFor="settings-display-name"
                      className="block text-xs font-medium text-[var(--wa-text-sec)]"
                    >
                      اسم العرض
                    </label>
                    <div className="mt-2 flex gap-2">
                      <input
                        id="settings-display-name"
                        type="text"
                        maxLength={64}
                        value={displayName}
                        onChange={(e) => setDisplayName(e.target.value)}
                        className="h-10 flex-1 rounded-xl border border-[var(--wa-border)] bg-[var(--wa-bg)] px-3 text-sm text-[var(--wa-text)] focus:border-[var(--wa-accent)] focus:outline-none"
                      />
                      <button
                        type="submit"
                        disabled={busy}
                        className="h-10 rounded-xl bg-[var(--wa-accent)] px-4 text-xs font-semibold text-white transition-colors hover:bg-[var(--wa-accent-hover)] disabled:opacity-60 whitespace-nowrap"
                      >
                        حفظ
                      </button>
                    </div>
                  </form>

                  {/* Bio / About */}
                  <form
                    onSubmit={(e) => void submitBio(e)}
                    className="rounded-2xl border border-[var(--wa-border)] bg-[var(--wa-sidebar)] p-4"
                  >
                    <label
                      htmlFor="settings-bio"
                      className="block text-xs font-medium text-[var(--wa-text-sec)]"
                    >
                      النبذة الشخصية
                    </label>
                    <textarea
                      id="settings-bio"
                      rows={2}
                      maxLength={APP_LIMITS.maxBioLength}
                      value={bioDraft}
                      onChange={(e) => setBioDraft(e.target.value)}
                      placeholder="اكتب نبذة قصيرة عنك..."
                      className="mt-2 w-full resize-none rounded-xl border border-[var(--wa-border)] bg-[var(--wa-bg)] p-3 text-xs leading-relaxed text-[var(--wa-text)] placeholder:text-[var(--wa-text-muted)] focus:border-[var(--wa-accent)] focus:outline-none"
                    />
                    <div className="mt-2 flex items-center justify-between">
                      <span className="font-mono text-[10px] text-[var(--wa-text-muted)] tabular-nums">
                        {bioDraft.length}/{APP_LIMITS.maxBioLength}
                      </span>
                      <button
                        type="submit"
                        disabled={busy}
                        className="h-8 rounded-xl bg-[var(--wa-input)] px-3.5 text-xs font-medium text-[var(--wa-text)] hover:bg-[var(--wa-hover)] disabled:opacity-60"
                      >
                        حفظ النبذة
                      </button>
                    </div>
                  </form>

                  {/* Phone number */}
                  <div className="rounded-2xl border border-[var(--wa-border)] bg-[var(--wa-sidebar)] p-4">
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-medium text-[var(--wa-text-sec)]">رقمك المفعّل</span>
                      <button
                        type="button"
                        onClick={() => setRevealPhoneInProfile((v) => !v)}
                        className="flex items-center gap-1 text-[11px] text-[var(--wa-text-sec)] hover:text-[var(--wa-text)]"
                      >
                        {revealPhoneInProfile ? (
                          <>
                            <EyeOff className="h-3.5 w-3.5" />
                            <span>إخفاء</span>
                          </>
                        ) : (
                          <>
                            <Eye className="h-3.5 w-3.5" />
                            <span>إظهار</span>
                          </>
                        )}
                      </button>
                    </div>
                    <div className="mt-2 flex items-center justify-between gap-2 rounded-xl bg-[var(--wa-bg)] px-3.5 py-2.5">
                      <span dir="ltr" className="font-mono text-sm text-[var(--wa-text)] tabular-nums">
                        {revealPhoneInProfile
                          ? formatPhoneDisplay(identity.phoneNumber)
                          : '••• ••• ••••'}
                      </span>
                      <button
                        type="button"
                        onClick={() => void handleCopyText(identity.phoneNumber, 'phone')}
                        className="flex items-center gap-1.5 rounded-lg bg-[#22272F] px-2.5 py-1.5 text-xs font-medium text-[var(--wa-text)] hover:bg-[#2C333D]"
                      >
                        {copiedPhone ? (
                          <>
                            <Check className="h-3.5 w-3.5 text-[var(--wa-accent-text)]" />
                            <span>تم النسخ</span>
                          </>
                        ) : (
                          <>
                            <Copy className="h-3.5 w-3.5" />
                            <span>نسخ</span>
                          </>
                        )}
                      </button>
                    </div>
                  </div>

                  {/* Public key fingerprint */}
                  {keyFingerprint && (
                    <div className="rounded-2xl border border-[var(--wa-border)] bg-[var(--wa-sidebar)] p-4">
                      <div className="flex items-center justify-between">
                        <div className="flex items-center gap-1.5 text-xs font-medium text-[var(--wa-text-sec)]">
                          <ShieldCheck className="h-4 w-4 text-[var(--wa-accent-text)]" />
                          <span>بصمة المفتاح العام (ECDH P-256)</span>
                        </div>
                        <button
                          type="button"
                          onClick={() => void handleCopyText(keyFingerprint, 'fp')}
                          className="flex items-center gap-1 text-[11px] text-[var(--wa-text-sec)] hover:text-[var(--wa-text)]"
                        >
                          {copiedFp ? (
                            <>
                              <Check className="h-3.5 w-3.5 text-[var(--wa-accent-text)]" />
                              <span>نُسخت</span>
                            </>
                          ) : (
                            <>
                              <Copy className="h-3.5 w-3.5" />
                              <span>نسخ</span>
                            </>
                          )}
                        </button>
                      </div>
                      <div
                        dir="ltr"
                        className="mt-2.5 rounded-xl bg-[var(--wa-bg)] px-3 py-3 text-center font-mono text-[13px] tracking-[0.16em] text-[var(--wa-accent-text)] tabular-nums"
                      >
                        {keyFingerprint}
                      </div>
                      <p className="mt-2 text-[11px] leading-relaxed text-[var(--wa-text-sec)]">
                        شارك هذه البصمة مع جهات اتصالك للتحقق من أصالة مفتاحك العام.
                      </p>
                    </div>
                  )}

                  {/* Switch number with inline confirmation */}
                  <div className="rounded-2xl border border-[var(--wa-border)] bg-[var(--wa-sidebar)] p-4">
                    {!confirmSwitch ? (
                      <button
                        type="button"
                        onClick={() => setConfirmSwitch(true)}
                        className="flex w-full items-center justify-center gap-2 rounded-xl border border-[var(--wa-accent)]/25 bg-[var(--wa-accent-soft)]/40 py-2.5 text-xs font-medium text-[var(--wa-danger)] transition-colors hover:bg-[var(--wa-accent-soft)]/70"
                      >
                        <LogOut className="h-4 w-4" />
                        <span>تبديل رقم الهاتف على هذا الجهاز</span>
                      </button>
                    ) : (
                      <div className="space-y-3">
                        <p className="text-xs leading-relaxed text-[var(--wa-text)]">
                          هل تريد تبديل الرقم؟ ستبقى محادثاتك مشفّرة ومحفوظة ويمكنك استعادتها لاحقاً بنفس الرقم والكود السري.
                        </p>
                        <div className="flex gap-2">
                          <button
                            type="button"
                            onClick={onSwitchNumber}
                            className="h-9 flex-1 rounded-xl bg-[var(--wa-accent)] text-xs font-semibold text-white hover:bg-[var(--wa-accent-hover)]"
                          >
                            نعم، تبديل الرقم
                          </button>
                          <button
                            type="button"
                            onClick={() => setConfirmSwitch(false)}
                            className="h-9 flex-1 rounded-xl bg-[var(--wa-input)] text-xs font-medium text-[var(--wa-text)] hover:bg-[var(--wa-hover)]"
                          >
                            إلغاء
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                </>
              ) : (
                <div className="rounded-2xl border border-[var(--wa-border)] bg-[var(--wa-sidebar)] p-6 text-center text-sm text-[var(--wa-text-sec)]">
                  لم يتم تفعيل رقم هاتف بعد. أغلق الإعدادات وأضف رقمك مباشرة من قائمة المحادثات.
                </div>
              )}
            </div>
          )}

          {/* PRIVACY & SECURITY */}
          {page === 'privacy' && (
            <div className="space-y-4">
              {/* Passcode & Devices */}
              <div className="divide-y divide-[var(--wa-border)] overflow-hidden rounded-2xl border border-[var(--wa-border)] bg-[var(--wa-sidebar)]">
                <NavRow
                  icon={<KeyRound className="h-[18px] w-[18px]" />}
                  iconBg="bg-[var(--wa-accent)]/15 text-[var(--wa-accent-text)]"
                  title="تغيير الكود السري للآلة الحاسبة"
                  description="إعادة تغليف مفتاح التشفير دون فقدان الرسائل"
                  onClick={() => navigateTo('passcode')}
                />
                {identity && (
                  <NavRow
                    icon={<Laptop className="h-[18px] w-[18px]" />}
                    iconBg="bg-[#3B82F6]/15 text-[#7FB0FA]"
                    title="الأجهزة والجلسات المرتبطة"
                    description="مراجعة الأجهزة النشطة وإلغاء الجلسات"
                    onClick={() => navigateTo('devices')}
                  />
                )}
              </div>

              {/* Profile visibility controls */}
              {identity && (
                <div className="divide-y divide-[var(--wa-border)] overflow-hidden rounded-2xl border border-[var(--wa-border)] bg-[var(--wa-sidebar)]">
                  {(
                    [
                      { key: 'lastSeen', label: 'من يرى آخر ظهور وحالة الاتصال' },
                      { key: 'avatar', label: 'من يرى الصورة الشخصية' },
                      { key: 'bio', label: 'من يرى النبذة الشخصية' },
                    ] as const
                  ).map((item) => (
                    <div key={item.key} className="flex items-center justify-between gap-3 px-4 py-3">
                      <span className="text-[13px] text-[var(--wa-text)]">{item.label}</span>
                      <select
                        value={privacySettings[item.key]}
                        onChange={(e) =>
                          void handlePrivacyFieldChange(
                            item.key,
                            e.target.value as PrivacyVisibility,
                          )
                        }
                        className="h-8 rounded-lg border border-[var(--wa-border)] bg-[var(--wa-bg)] px-2 text-xs text-[var(--wa-text)] focus:border-[var(--wa-accent)] focus:outline-none"
                      >
                        {VISIBILITY_OPTIONS.map((opt) => (
                          <option key={opt.value} value={opt.value}>
                            {opt.label}
                          </option>
                        ))}
                      </select>
                    </div>
                  ))}
                </div>
              )}

              {/* Unlock trigger & auto-lock */}
              <div className="divide-y divide-[var(--wa-border)] overflow-hidden rounded-2xl border border-[var(--wa-border)] bg-[var(--wa-sidebar)]">
                <div className="p-4">
                  <div className="text-[13px] font-medium text-[var(--wa-text)]">آلية الفتح في الآلة الحاسبة</div>
                  <div className="mt-2.5 grid grid-cols-2 gap-2">
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void handleTriggerChange('equals')}
                      className={`rounded-xl border px-3 py-2.5 text-right transition-colors ${
                        triggerMode === 'equals'
                          ? 'border-[var(--wa-accent)]/60 bg-[var(--wa-accent-soft)] text-[var(--wa-text)]'
                          : 'border-[var(--wa-border)] bg-[var(--wa-bg)] text-[var(--wa-text-sec)] hover:text-[var(--wa-text)]'
                      }`}
                    >
                      <div className="text-xs font-semibold">ضغطة واحدة (=)</div>
                      <div className="mt-0.5 text-[11px] opacity-80">فتح فوري عند المطابقة</div>
                    </button>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void handleTriggerChange('double_equals')}
                      className={`rounded-xl border px-3 py-2.5 text-right transition-colors ${
                        triggerMode === 'double_equals'
                          ? 'border-[var(--wa-accent)]/60 bg-[var(--wa-accent-soft)] text-[var(--wa-text)]'
                          : 'border-[var(--wa-border)] bg-[var(--wa-bg)] text-[var(--wa-text-sec)] hover:text-[var(--wa-text)]'
                      }`}
                    >
                      <div className="text-xs font-semibold">ضغطتان (==)</div>
                      <div className="mt-0.5 text-[11px] opacity-80">ناتج للتمويه أولاً</div>
                    </button>
                  </div>
                </div>

                <div className="flex items-center justify-between gap-3 px-4 py-3.5">
                  <div className="min-w-0">
                    <div className="text-[13.5px] font-medium text-[var(--wa-text)]">
                      القفل التلقائي عند الخمول
                    </div>
                    <div className="mt-0.5 text-[11.5px] text-[var(--wa-text-sec)]">
                      يتوقف مؤقتاً أثناء المكالمات النشطة
                    </div>
                  </div>
                  <select
                    aria-label="القفل التلقائي عند الخمول"
                    disabled={busy}
                    value={autoLockMinutes}
                    onChange={(e) => void handleAutoLockChange(Number(e.target.value))}
                    className="h-9 shrink-0 rounded-xl border border-[var(--wa-border)] bg-[var(--wa-bg)] px-2.5 text-xs text-[var(--wa-text)] focus:border-[var(--wa-accent)] focus:outline-none"
                  >
                    {AUTO_LOCK_OPTIONS.map((opt) => (
                      <option key={opt.value} value={opt.value}>
                        {opt.label}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              {/* Privacy toggles */}
              <div className="divide-y divide-[var(--wa-border)] overflow-hidden rounded-2xl border border-[var(--wa-border)] bg-[var(--wa-sidebar)]">
                <SwitchRow
                  icon={<Lock className="h-[17px] w-[17px]" />}
                  iconBg="bg-[var(--wa-accent)]/15 text-[var(--wa-accent-text)]"
                  title="القفل الفوري عند إخفاء التطبيق"
                  description="يقفل الخزنة تلقائياً عند مغادرة التبويب (ما عدا أثناء المكالمات)"
                  checked={uiSettings.lockOnHide}
                  onChange={(next) =>
                    handleInstantUiChange(
                      { lockOnHide: next },
                      next ? 'تم تفعيل القفل عند الإخفاء.' : 'تم تعطيل القفل عند الإخفاء.',
                    )
                  }
                />
                <SwitchRow
                  icon={<Check className="h-[17px] w-[17px]" />}
                  iconBg="bg-[var(--wa-accent)]/15 text-[var(--wa-accent-text)]"
                  title="مؤشرات القراءة (الصحّين الخضر)"
                  description="إرسال حالة قراءة الرسائل للطرف الآخر"
                  checked={uiSettings.sendReadReceipts}
                  onChange={(next) =>
                    handleInstantUiChange(
                      { sendReadReceipts: next },
                      next ? 'تم تفعيل إرسال مؤشرات القراءة.' : 'تم إيقاف إرسال مؤشرات القراءة.',
                    )
                  }
                />
                <SwitchRow
                  icon={<EyeOff className="h-[17px] w-[17px]" />}
                  title="إخفاء أرقام الهواتف في القائمة"
                  description="يستبدل الأرقام بعبارة مخفية لحماية الشاشة من التطفل"
                  checked={uiSettings.hidePhoneInList}
                  onChange={(next) =>
                    handleInstantUiChange(
                      { hidePhoneInList: next },
                      next ? 'تم إخفاء الأرقام في القائمة.' : 'تم إظهار الأرقام في القائمة.',
                    )
                  }
                />
              </div>
            </div>
          )}

          {/* CHANGE PASSCODE */}
          {page === 'passcode' && (
            <form onSubmit={(e) => void submitCodeChange(e)} className="space-y-4">
              <div className="flex items-start gap-2.5 rounded-2xl border border-[var(--wa-border)] bg-[var(--wa-sidebar)] p-3.5 text-xs leading-relaxed text-[var(--wa-text-sec)]">
                <KeyRound className="mt-0.5 h-4 w-4 shrink-0 text-[#E07A2F]" />
                <p>
                  عند تغيير الكود السري يُعاد تغليف مفتاح التشفير الخاص برقمك تلقائياً دون فقدان رسائلك السابقة.
                </p>
              </div>

              <div className="space-y-3.5 rounded-2xl border border-[var(--wa-border)] bg-[var(--wa-sidebar)] p-4">
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between">
                    <label htmlFor="cur-code" className="text-xs font-medium text-[var(--wa-text)]">
                      الكود السري الحالي
                    </label>
                    <div className="flex items-center gap-1" dir="ltr">
                      {OP_CHIPS.map((op) => (
                        <button
                          key={op}
                          type="button"
                          onClick={() => appendOp(op, 'current')}
                          className="rounded-md bg-[var(--wa-input)] px-2 py-0.5 font-mono text-xs text-[var(--wa-accent-text)] hover:bg-[var(--wa-hover)]"
                        >
                          {op}
                        </button>
                      ))}
                    </div>
                  </div>
                  <input
                    id="cur-code"
                    type="password"
                    dir="ltr"
                    maxLength={32}
                    value={currentCode}
                    onChange={(e) => setCurrentCode(e.target.value)}
                    placeholder="الكود الحالي"
                    className="h-11 w-full rounded-xl border border-[var(--wa-border)] bg-[var(--wa-bg)] px-3.5 font-mono text-sm text-[var(--wa-text)] placeholder:text-[var(--wa-text-muted)] focus:border-[var(--wa-accent)] focus:outline-none"
                  />
                </div>

                <div className="space-y-1.5">
                  <div className="flex items-center justify-between">
                    <label htmlFor="new-code" className="text-xs font-medium text-[var(--wa-text)]">
                      الكود السري الجديد
                    </label>
                    <div className="flex items-center gap-1" dir="ltr">
                      {OP_CHIPS.map((op) => (
                        <button
                          key={op}
                          type="button"
                          onClick={() => appendOp(op, 'new')}
                          className="rounded-md bg-[var(--wa-input)] px-2 py-0.5 font-mono text-xs text-[var(--wa-accent-text)] hover:bg-[var(--wa-hover)]"
                        >
                          {op}
                        </button>
                      ))}
                    </div>
                  </div>
                  <input
                    id="new-code"
                    type="text"
                    dir="ltr"
                    maxLength={32}
                    value={newCode}
                    onChange={(e) => setNewCode(e.target.value)}
                    placeholder="مثال: 888×22"
                    className="h-11 w-full rounded-xl border border-[var(--wa-border)] bg-[var(--wa-bg)] px-3.5 font-mono text-sm text-[var(--wa-text)] placeholder:text-[var(--wa-text-muted)] focus:border-[var(--wa-accent)] focus:outline-none tabular-nums"
                  />
                </div>

                <div className="space-y-1.5">
                  <label htmlFor="cfm-code" className="block text-xs font-medium text-[var(--wa-text)]">
                    تأكيد الكود الجديد
                  </label>
                  <input
                    id="cfm-code"
                    type="text"
                    dir="ltr"
                    maxLength={32}
                    value={confirmCode}
                    onChange={(e) => setConfirmCode(e.target.value)}
                    placeholder="أعد كتابة الكود الجديد"
                    className="h-11 w-full rounded-xl border border-[var(--wa-border)] bg-[var(--wa-bg)] px-3.5 font-mono text-sm text-[var(--wa-text)] placeholder:text-[var(--wa-text-muted)] focus:border-[var(--wa-accent)] focus:outline-none tabular-nums"
                  />
                </div>
              </div>

              <button
                type="submit"
                disabled={busy}
                className="flex h-11 w-full items-center justify-center rounded-xl bg-[var(--wa-accent)] text-sm font-semibold text-white transition-colors hover:bg-[var(--wa-accent-hover)] disabled:opacity-60"
              >
                {busy ? 'جارٍ التحديث...' : 'حفظ الكود الجديد'}
              </button>
            </form>
          )}

          {/* DEVICES & SESSIONS */}
          {page === 'devices' && (
            <div className="space-y-4">
              <p className="text-xs leading-relaxed text-[var(--wa-text-sec)]">
                تُسجّل هنا المتصفحات التي تم فتح حسابك عليها لتتمكن من إيقاف أي جلسة غير معروفة.
              </p>
              {sessions.length === 0 ? (
                <div className="rounded-2xl border border-[var(--wa-border)] bg-[var(--wa-sidebar)] p-6 text-center text-xs text-[var(--wa-text-sec)]">
                  لا توجد جلسات مسجّلة حالياً.
                </div>
              ) : (
                <div className="divide-y divide-[var(--wa-border)] overflow-hidden rounded-2xl border border-[var(--wa-border)] bg-[var(--wa-sidebar)]">
                  {sessions.map((s) => {
                    const isCurrent = s.id === currentSessionId;
                    const seenMs = s.lastSeenAt?.toMillis?.() ?? 0;
                    return (
                      <div key={s.id} className="flex items-center justify-between gap-3 px-4 py-3.5">
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-2 text-sm font-medium text-[var(--wa-text)]">
                            <Laptop className="h-4 w-4 shrink-0 text-[#7FB0FA]" />
                            <span className="truncate">{s.deviceLabel}</span>
                            {isCurrent && (
                              <span className="rounded bg-[var(--wa-accent)]/20 px-1.5 py-0.5 text-[10px] text-[var(--wa-accent-text)]">
                                هذا الجهاز
                              </span>
                            )}
                            {s.revoked && (
                              <span className="rounded bg-[#D9534F]/20 px-1.5 py-0.5 text-[10px] text-[var(--wa-danger)]">
                                موقوفة
                              </span>
                            )}
                          </div>
                          {seenMs > 0 && (
                            <div className="mt-0.5 font-mono text-[11px] text-[var(--wa-text-sec)] tabular-nums">
                              {new Intl.DateTimeFormat('ar', {
                                day: 'numeric',
                                month: 'short',
                                hour: '2-digit',
                                minute: '2-digit',
                              }).format(new Date(seenMs))}
                            </div>
                          )}
                        </div>
                        {!isCurrent && identity && (
                          <button
                            type="button"
                            onClick={() => {
                              if (s.revoked) {
                                void deleteDeviceSession(identity.phoneHash, s.id);
                              } else {
                                void revokeDeviceSession(identity.phoneHash, s.id);
                              }
                            }}
                            className="shrink-0 rounded-lg bg-[var(--wa-input)] px-2.5 py-1.5 text-[11px] text-[var(--wa-danger)] hover:bg-[var(--wa-hover)]"
                          >
                            {s.revoked ? 'حذف' : 'إيقاف'}
                          </button>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          {/* CHATS & APPEARANCE */}
          {page === 'chats' && (
            <div className="space-y-4">
              {/* Font size + live preview */}
              <div className="rounded-2xl border border-[var(--wa-border)] bg-[var(--wa-sidebar)] p-4">
                <div className="text-[13.5px] font-medium text-[var(--wa-text)]">حجم خط الرسائل</div>
                <div className="mt-3 grid grid-cols-3 gap-1.5 rounded-xl bg-[var(--wa-bg)] p-1">
                  {FONT_SIZE_OPTIONS.map((opt) => (
                    <button
                      key={opt.value}
                      type="button"
                      onClick={() => handleInstantUiChange({ fontSize: opt.value })}
                      className={`h-9 rounded-lg text-xs font-medium transition-colors ${
                        uiSettings.fontSize === opt.value
                          ? 'bg-[var(--wa-input)] text-[var(--wa-text)]'
                          : 'text-[var(--wa-text-sec)] hover:text-[var(--wa-text)]'
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>

                {/* Live bubble preview */}
                <div className="mt-3.5 space-y-2 rounded-xl bg-[var(--wa-bg)] p-3">
                  <div className="flex justify-end">
                    <div className="max-w-[85%] rounded-2xl rounded-tl-md bg-[var(--wa-panel)] px-3 py-2 text-[var(--wa-text)]">
                      <p className={`${previewFontClass} leading-relaxed`}>
                        مرحباً، هذا مثال لحجم الخط في الرسائل.
                      </p>
                    </div>
                  </div>
                  <div className="flex justify-start">
                    <div className="max-w-[85%] rounded-2xl rounded-tr-md bg-[var(--wa-accent-soft)] px-3 py-2 text-[var(--wa-text)]">
                      <p className={`${previewFontClass} leading-relaxed`}>
                        ممتاز، واضح ومريح للعين.
                      </p>
                    </div>
                  </div>
                </div>
              </div>

              {/* Theme & Language */}
              <div className="divide-y divide-[var(--wa-border)] overflow-hidden rounded-2xl border border-[var(--wa-border)] bg-[var(--wa-sidebar)]">
                <div className="flex items-center justify-between gap-3 px-4 py-3.5">
                  <div className="flex items-center gap-2.5">
                    {uiSettings.theme === 'light' ? (
                      <Sun className="h-4 w-4 text-[var(--wa-accent-text)]" />
                    ) : (
                      <Moon className="h-4 w-4 text-[#7FB0FA]" />
                    )}
                    <span className="text-[13.5px] font-medium text-[var(--wa-text)]">المظهر</span>
                  </div>
                  <div className="flex gap-1 rounded-xl bg-[var(--wa-bg)] p-1">
                    <button
                      type="button"
                      onClick={() => handleInstantUiChange({ theme: 'dark' })}
                      className={`rounded-lg px-3 py-1.5 text-xs font-medium ${
                        uiSettings.theme === 'dark'
                          ? 'bg-[var(--wa-input)] text-[var(--wa-text)]'
                          : 'text-[var(--wa-text-sec)]'
                      }`}
                    >
                      داكن
                    </button>
                    <button
                      type="button"
                      onClick={() => handleInstantUiChange({ theme: 'light' })}
                      className={`rounded-lg px-3 py-1.5 text-xs font-medium ${
                        uiSettings.theme === 'light'
                          ? 'bg-[var(--wa-input)] text-[var(--wa-text)]'
                          : 'text-[var(--wa-text-sec)]'
                      }`}
                    >
                      فاتح
                    </button>
                  </div>
                </div>

                <div className="flex items-center justify-between gap-3 px-4 py-3.5">
                  <div className="flex items-center gap-2.5">
                    <Globe className="h-4 w-4 text-[var(--wa-accent-text)]" />
                    <span className="text-[13.5px] font-medium text-[var(--wa-text)]">اللغة والاتجاه</span>
                  </div>
                  <div className="flex gap-1 rounded-xl bg-[var(--wa-bg)] p-1">
                    <button
                      type="button"
                      onClick={() => handleInstantUiChange({ language: 'ar' })}
                      className={`rounded-lg px-3 py-1.5 text-xs font-medium ${
                        uiSettings.language === 'ar'
                          ? 'bg-[var(--wa-input)] text-[var(--wa-text)]'
                          : 'text-[var(--wa-text-sec)]'
                      }`}
                    >
                      العربية
                    </button>
                    <button
                      type="button"
                      onClick={() => handleInstantUiChange({ language: 'en' })}
                      className={`rounded-lg px-3 py-1.5 text-xs font-medium ${
                        uiSettings.language === 'en'
                          ? 'bg-[var(--wa-input)] text-[var(--wa-text)]'
                          : 'text-[var(--wa-text-sec)]'
                      }`}
                    >
                      English
                    </button>
                  </div>
                </div>

                <button
                  type="button"
                  onClick={() => setWallpaperOpen(true)}
                  className="flex w-full items-center justify-between gap-3 px-4 py-3.5 text-right hover:bg-[var(--wa-hover)]"
                >
                  <div className="flex items-center gap-2.5">
                    <Palette className="h-4 w-4 text-[var(--wa-accent-text)]" />
                    <div>
                      <div className="text-[13.5px] font-medium text-[var(--wa-text)]">خلفية الدردشة</div>
                      <div className="text-[11px] text-[var(--wa-text-sec)]">ألوان، تدرّجات، أو صورة من جهازك</div>
                    </div>
                  </div>
                  <ChevronLeft className="h-4 w-4 shrink-0 text-[var(--wa-text-muted)]" />
                </button>
              </div>

              {/* Composer & bubble cleanliness toggles */}
              <div className="divide-y divide-[var(--wa-border)] overflow-hidden rounded-2xl border border-[var(--wa-border)] bg-[var(--wa-sidebar)]">
                <SwitchRow
                  icon={<MessageSquare className="h-[17px] w-[17px]" />}
                  iconBg="bg-[var(--wa-accent)]/15 text-[var(--wa-accent-text)]"
                  title="الإرسال بزر Enter"
                  description="عند التعطيل ينشئ Enter سطراً جديداً ويُرسل بالزر فقط"
                  checked={uiSettings.sendOnEnter}
                  onChange={(next) => handleInstantUiChange({ sendOnEnter: next })}
                />
                <SwitchRow
                  icon={<Eye className="h-[17px] w-[17px]" />}
                  title="إظهار زر معاينة التشفير على الرسائل"
                  description="عند التعطيل تبدو الفقاعات نقية وبسيطة مثل واتساب وتليجرام"
                  checked={uiSettings.showCipherInspectButton}
                  onChange={(next) => handleInstantUiChange({ showCipherInspectButton: next })}
                />
              </div>
            </div>
          )}

          {/* NOTIFICATIONS & CALLS */}
          {page === 'calls' && (
            <div className="space-y-4">
              <div className="divide-y divide-[var(--wa-border)] overflow-hidden rounded-2xl border border-[var(--wa-border)] bg-[var(--wa-sidebar)]">
                <SwitchRow
                  icon={<Bell className="h-[17px] w-[17px]" />}
                  iconBg="bg-[#3B82F6]/15 text-[#7FB0FA]"
                  title="أصوات الرنين والتنبيهات"
                  description="نغمة المكالمات الواردة والصادرة وتنبيه خفيف للرسائل الجديدة"
                  checked={uiSettings.enableSounds}
                  onChange={(next) =>
                    handleInstantUiChange(
                      { enableSounds: next },
                      next ? 'تم تشغيل الأصوات.' : 'تم كتم جميع الأصوات.',
                    )
                  }
                />
                <SwitchRow
                  icon={<Bell className="h-[17px] w-[17px]" />}
                  iconBg="bg-[var(--wa-accent)]/15 text-[var(--wa-accent-text)]"
                  title={isCapacitorAndroid() ? 'إشعارات Android' : 'إشعارات المتصفح عند التواجد في الخلفية'}
                  description={
                    isCapacitorAndroid()
                      ? nativeNotifPerm === 'permanently_denied'
                        ? 'مرفوضة بشكل دائم — اضغط فتح إعدادات التطبيق أدناه لتفعيلها'
                        : nativeNotifPerm === 'granted'
                          ? 'مفعّلة بمحتوى مخفي افتراضياً لحماية الخصوصية'
                          : 'لا تُطلب إلا عند تفعيلك لهذا الخيار'
                      : notifPermission === 'unsupported'
                        ? 'المتصفح الحالي لا يدعم إشعارات سطح المكتب'
                        : notifPermission === 'denied'
                          ? 'تم رفض إذن الإشعارات في إعدادات المتصفح'
                          : 'تنبيهات للرسائل والمكالمات الواردة والفائتة أثناء فتح التبويب'
                  }
                  checked={uiSettings.browserNotifications}
                  onChange={(next) => void handleToggleBrowserNotifications(next)}
                />
                <SwitchRow
                  icon={<EyeOff className="h-[17px] w-[17px]" />}
                  title="إخفاء محتوى الرسائل على شاشة الإشعارات"
                  description="يُظهر تنبيهاً مموهاً بدون نص الرسالة أو اسم المرسل لحماية الخصوصية"
                  checked={uiSettings.hideNotificationPreview}
                  onChange={(next) => handleInstantUiChange({ hideNotificationPreview: next })}
                />
                <SwitchRow
                  icon={<ShieldCheck className="h-[17px] w-[17px]" />}
                  iconBg="bg-[var(--wa-accent)]/15 text-[var(--wa-accent-text)]"
                  title="إظهار رقم الأمان أثناء المكالمات"
                  description="يعرض بصمة التحقق أعلى شاشة الاتصال الصوتي والمرئي"
                  checked={uiSettings.showSafetyNumberInCall}
                  onChange={(next) => handleInstantUiChange({ showSafetyNumberInCall: next })}
                />
              </div>

              {/* External Push (FCM Web + Native Android APK) status & explicit activation */}
              <div className="rounded-2xl border border-[var(--wa-border)] bg-[var(--wa-sidebar)] p-4">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2 text-xs font-medium text-[var(--wa-text)]">
                    <Bell className="h-4 w-4 text-[var(--wa-accent-text)]" />
                    <span>{isCapacitorAndroid() ? 'إشعارات الدفع (Android FCM)' : 'إشعارات الدفع الخارجية (FCM)'}</span>
                  </div>
                  <span
                    className={`rounded-full px-2.5 py-0.5 text-[10.5px] font-medium ${
                      pushStatus?.fcmTokenStoredLocally
                        ? 'bg-[var(--wa-accent-soft)] text-[var(--wa-accent-text)]'
                        : 'bg-[var(--wa-hover)] text-[var(--wa-text-sec)]'
                    }`}
                  >
                    {pushStatus?.fcmTokenStoredLocally ? 'مربوط بالخادم' : 'بحاجة إعداد خارجي'}
                  </span>
                </div>

                <div className="mt-2.5 space-y-1.5 text-[11.5px] text-[var(--wa-text-sec)]">
                  {isCapacitorAndroid() ? (
                    <>
                      <div className="flex items-center justify-between gap-2">
                        <span>إذن الإشعارات على Android</span>
                        <span className="text-[var(--wa-text)]">
                          {nativeNotifPerm === 'granted'
                            ? 'ممنوح'
                            : nativeNotifPerm === 'permanently_denied'
                              ? 'مرفوض نهائياً'
                              : nativeNotifPerm === 'denied'
                                ? 'مرفوض'
                                : 'لم يُطلب بعد'}
                        </span>
                      </div>
                      <div className="flex items-center justify-between gap-2">
                        <span>القنوات (messages / calls)</span>
                        <span className="text-[var(--wa-text)]">مهيأة محلياً</span>
                      </div>
                    </>
                  ) : (
                    <>
                      <div className="flex items-center justify-between gap-2">
                        <span>عامل الخدمة (/sw.js)</span>
                        <span className="text-[var(--wa-text)]">
                          {pushStatus?.activeServiceWorker ? 'نشط' : 'غير نشط (يعمل في الإنتاج)'}
                        </span>
                      </div>
                      <div className="flex items-center justify-between gap-2">
                        <span>مفتاح Web Push (VAPID)</span>
                        <span className="text-[var(--wa-text)]">
                          {pushStatus?.vapidConfigured ? 'مهيأ' : 'غير مضاف'}
                        </span>
                      </div>
                    </>
                  )}
                  <div className="flex items-center justify-between gap-2">
                    <span>خادم تسجيل الأجهزة + Auth</span>
                    <span className="text-[var(--wa-text)]">
                      {pushStatus?.backendConfigured && pushStatus?.serverAuthAvailable
                        ? 'جاهز'
                        : 'غير مكتمل'}
                    </span>
                  </div>
                </div>

                <p className="mt-2.5 text-[11px] leading-relaxed text-[var(--wa-text-muted)]">
                  {isCapacitorAndroid()
                    ? 'جميع إشعارات الدفع مموهة افتراضياً («الحاسبة» / «لديك رسالة جديدة») ولا تتضمن نص الرسائل أو مفاتيح التشفير. يتطلب التفعيل ملف google-services.json ورابط Push API على الخادم.'
                    : 'جميع إشعارات الدفع مموهة افتراضياً («آلة حاسبة» / «لديك رسالة جديدة») ولا تتضمن نص الرسائل أو مفاتيح التشفير. الواجهة مهيأة أيضاً لاستقبال رموز Android (android-fcm) مستقبلاً.'}
                </p>

                {pushNotice && (
                  <div
                    className={`mt-2.5 rounded-xl border px-3 py-2 text-[11.5px] leading-relaxed ${
                      pushNotice.ok
                        ? 'border-[var(--wa-accent)]/30 bg-[var(--wa-accent-soft)] text-[var(--wa-accent-text)]'
                        : 'border-amber-500/30 bg-amber-500/10 text-amber-200'
                    }`}
                  >
                    {pushNotice.text}
                  </div>
                )}

                <div className="mt-3 flex flex-wrap gap-2">
                  <button
                    type="button"
                    disabled={pushBusy || !identity?.phoneHash}
                    onClick={() => void handleEnableExternalPush()}
                    className="rounded-xl bg-[var(--wa-accent)] px-3.5 py-2 text-xs font-medium text-[#0B141A] transition-opacity hover:opacity-90 disabled:opacity-50"
                  >
                    {pushBusy ? 'جارٍ التحقق...' : 'تفعيل وفحص إشعارات الدفع'}
                  </button>
                  {isCapacitorAndroid() && nativeNotifPerm === 'permanently_denied' && (
                    <button
                      type="button"
                      onClick={() => void openNativeAppSettings()}
                      className="rounded-xl border border-amber-500/40 bg-amber-500/10 px-3.5 py-2 text-xs font-medium text-amber-200 transition-colors hover:bg-amber-500/20"
                    >
                      فتح إعدادات التطبيق
                    </button>
                  )}
                  {pushStatus?.fcmTokenStoredLocally && (
                    <button
                      type="button"
                      disabled={pushBusy || !identity?.phoneHash}
                      onClick={() => void handleDisableExternalPush()}
                      className="rounded-xl border border-[var(--wa-border)] px-3.5 py-2 text-xs font-medium text-[var(--wa-text-sec)] transition-colors hover:bg-[var(--wa-hover)] disabled:opacity-50"
                    >
                      إلغاء تسجيل الجهاز
                    </button>
                  )}
                </div>
              </div>

              {/* Clean WebRTC readiness note */}
              <div className="rounded-2xl border border-[var(--wa-border)] bg-[var(--wa-sidebar)] p-4">
                <div className="flex items-center gap-2 text-xs font-medium text-[var(--wa-text)]">
                  <Phone className="h-4 w-4 text-[var(--wa-accent-text)]" />
                  <span>حالة الاتصال المباشر (WebRTC)</span>
                </div>
                <p className="mt-2 text-xs leading-relaxed text-[var(--wa-text-sec)]">
                  {hasTurnConfigured
                    ? 'المكالمات المباشرة والترحيل الإضافي جاهزان ويعملان بتشفير كامل من طرف إلى طرف.'
                    : 'يعمل تلقائياً دون الحاجة لأي متغيرات بيئة أو إعدادات إضافية — المكالمات مباشرة ومشفّرة (DTLS-SRTP + E2EE) عبر عدة خوادم اتصال عالمية.'}
                </p>
              </div>
            </div>
          )}

          {/* STORAGE & DATA */}
          {page === 'storage' && (
            <div className="space-y-4">
              {storageUsage && (
                <>
                  <div className="rounded-2xl border border-[var(--wa-border)] bg-[var(--wa-sidebar)] p-4">
                    <div className="flex items-center justify-between gap-2 text-xs">
                      <span className="font-medium text-[var(--wa-text)]">محرك التخزين المحلي</span>
                      <span className="rounded-full bg-[var(--wa-accent-soft)] px-2.5 py-0.5 text-[10.5px] font-medium text-[var(--wa-accent-text)]">
                        جاهز للنسخ الاحتياطي مستقبلاً
                      </span>
                    </div>
                    <div className="mt-1.5 text-[11.5px] text-[var(--wa-text-sec)]">
                      {getStorageBackendLabel(storageUsage.backend)}
                    </div>
                    <div className="mt-3 flex items-center justify-between border-t border-[var(--wa-border)] pt-3 text-xs">
                      <span className="text-[var(--wa-text-sec)]">إجمالي التخزين الدائم (لا يُحذف مع Cache)</span>
                      <span dir="ltr" className="font-mono font-medium text-[var(--wa-text)] tabular-nums">
                        {formatFileSize(storageUsage.permanentTotalBytes) || '0 B'}
                      </span>
                    </div>
                    <div className="mt-1.5 flex items-center justify-between text-xs">
                      <span className="text-[var(--wa-text-sec)]">الملفات المؤقتة (Cache)</span>
                      <span dir="ltr" className="font-mono text-[var(--wa-text-sec)] tabular-nums">
                        {formatFileSize(storageUsage.cacheTotalBytes) || '0 B'} ({storageUsage.cacheTotalCount})
                      </span>
                    </div>
                  </div>

                  <div className="divide-y divide-[var(--wa-border)] overflow-hidden rounded-2xl border border-[var(--wa-border)] bg-[var(--wa-sidebar)]">
                    <div className="flex items-center justify-between px-4 py-3 text-xs">
                      <span className="text-[var(--wa-text)]">المحادثات المحفوظة محلياً</span>
                      <span dir="ltr" className="font-mono text-[var(--wa-text-sec)] tabular-nums">
                        {storageUsage.conversationsCount}
                      </span>
                    </div>
                    <div className="flex items-center justify-between px-4 py-3 text-xs">
                      <span className="text-[var(--wa-text)]">الرسائل المشفّرة المحفوظة محلياً</span>
                      <span dir="ltr" className="font-mono text-[var(--wa-text-sec)] tabular-nums">
                        {storageUsage.messagesCount} · {formatFileSize(storageUsage.messagesBytes) || '0 B'}
                      </span>
                    </div>
                    <div className="flex items-center justify-between px-4 py-3 text-xs">
                      <span className="text-[var(--wa-text)]">الصور المشفّرة</span>
                      <span dir="ltr" className="font-mono text-[var(--wa-text-sec)] tabular-nums">
                        {storageUsage.categories.images.count} · {formatFileSize(storageUsage.categories.images.bytes) || '0 B'}
                      </span>
                    </div>
                    <div className="flex items-center justify-between px-4 py-3 text-xs">
                      <span className="text-[var(--wa-text)]">التسجيلات الصوتية المشفّرة</span>
                      <span dir="ltr" className="font-mono text-[var(--wa-text-sec)] tabular-nums">
                        {storageUsage.categories.audio.count} · {formatFileSize(storageUsage.categories.audio.bytes) || '0 B'}
                      </span>
                    </div>
                    <div className="flex items-center justify-between px-4 py-3 text-xs">
                      <span className="text-[var(--wa-text)]">مقاطع الفيديو المشفّرة</span>
                      <span dir="ltr" className="font-mono text-[var(--wa-text-sec)] tabular-nums">
                        {storageUsage.categories.video.count} · {formatFileSize(storageUsage.categories.video.bytes) || '0 B'}
                      </span>
                    </div>
                    <div className="flex items-center justify-between px-4 py-3 text-xs">
                      <span className="text-[var(--wa-text)]">المستندات المشفّرة</span>
                      <span dir="ltr" className="font-mono text-[var(--wa-text-sec)] tabular-nums">
                        {storageUsage.categories.documents.count} · {formatFileSize(storageUsage.categories.documents.bytes) || '0 B'}
                      </span>
                    </div>
                    <div className="flex items-center justify-between px-4 py-3 text-xs">
                      <span className="text-[var(--wa-text)]">الصور الشخصية والخلفيات والملصقات</span>
                      <span dir="ltr" className="font-mono text-[var(--wa-text-sec)] tabular-nums">
                        {storageUsage.categories.avatars.count +
                          storageUsage.categories.wallpapers.count +
                          storageUsage.categories.stickers.count}{' '}
                        ·{' '}
                        {formatFileSize(
                          storageUsage.categories.avatars.bytes +
                            storageUsage.categories.wallpapers.bytes +
                            storageUsage.categories.stickers.bytes,
                        ) || '0 B'}
                      </span>
                    </div>
                    <div className="flex items-center justify-between px-4 py-3 text-xs">
                      <span className="text-[var(--wa-text)]">طابور الإرسال بانتظار الإنترنت</span>
                      <span dir="ltr" className="font-mono text-[var(--wa-accent-text)] tabular-nums">
                        {storageUsage.outboxPendingCount + storageUsage.outboxFailedCount}
                      </span>
                    </div>
                  </div>

                  <div className="rounded-2xl border border-[var(--wa-border)] bg-[var(--wa-sidebar)] p-4">
                    <button
                      type="button"
                      disabled={cleaningCache}
                      onClick={() => void handleCleanTempCache()}
                      className="flex h-10 w-full items-center justify-between rounded-xl bg-[var(--wa-accent-soft)] px-3.5 text-xs font-medium text-[var(--wa-accent-text)] transition-opacity hover:opacity-90 disabled:opacity-50"
                    >
                      <span>{cleaningCache ? 'جارٍ تنظيف الملفات المؤقتة...' : 'تنظيف الملفات المؤقتة (Cache) فقط'}</span>
                      <Database className="h-3.5 w-3.5" />
                    </button>
                    <p className="mt-2 text-[11px] leading-relaxed text-[var(--wa-text-sec)]">
                      يزيل الملفات المؤقتة فقط ولا يحذف أبداً المحادثات أو الوسائط الدائمة أو الرسائل المنتظرة.
                    </p>
                  </div>
                </>
              )}

              <div className="divide-y divide-[var(--wa-border)] overflow-hidden rounded-2xl border border-[var(--wa-border)] bg-[var(--wa-sidebar)]">
                <div className="flex items-center justify-between px-4 py-3.5 text-sm">
                  <span className="text-[var(--wa-text)]">جهات الاتصال المحفوظة محلياً</span>
                  <span className="font-mono text-xs text-[var(--wa-text)] tabular-nums">
                    {stats.savedContactsCount}
                  </span>
                </div>
                <div className="flex items-center justify-between px-4 py-3.5 text-sm">
                  <span className="text-[var(--wa-text)]">الأرقام المخزّنة مؤقتاً</span>
                  <span className="font-mono text-xs text-[var(--wa-text)] tabular-nums">
                    {stats.cachedPhonesCount}
                  </span>
                </div>
                <div className="flex items-center justify-between px-4 py-3.5 text-sm">
                  <span className="text-[var(--wa-text)]">سجل عمليات الآلة الحاسبة</span>
                  <span className="font-mono text-xs text-[var(--wa-text)] tabular-nums">
                    {stats.calcHistoryCount}
                  </span>
                </div>
              </div>

              <div className="space-y-2.5 rounded-2xl border border-[var(--wa-border)] bg-[var(--wa-sidebar)] p-4">
                {confirmClearTarget === null ? (
                  <>
                    <button
                      type="button"
                      onClick={() => setConfirmClearTarget('history')}
                      className="flex h-10 w-full items-center justify-between rounded-xl bg-[var(--wa-bg)] px-3.5 text-xs font-medium text-[var(--wa-text)] transition-colors hover:bg-[var(--wa-hover)] hover:text-[var(--wa-text)]"
                    >
                      <span>مسح سجل الآلة الحاسبة</span>
                      <Trash2 className="h-3.5 w-3.5 text-[var(--wa-text-sec)]" />
                    </button>
                    <button
                      type="button"
                      onClick={() => setConfirmClearTarget('contacts')}
                      className="flex h-10 w-full items-center justify-between rounded-xl bg-[var(--wa-bg)] px-3.5 text-xs font-medium text-[var(--wa-text)] transition-colors hover:bg-[var(--wa-hover)] hover:text-[var(--wa-text)]"
                    >
                      <span>مسح جهات الاتصال المحفوظة محلياً</span>
                      <Trash2 className="h-3.5 w-3.5 text-[var(--wa-text-sec)]" />
                    </button>
                    <button
                      type="button"
                      onClick={() => setConfirmClearTarget('all')}
                      className="flex h-10 w-full items-center justify-between rounded-xl border border-[var(--wa-accent)]/25 bg-[var(--wa-accent-soft)]/40 px-3.5 text-xs font-medium text-[var(--wa-danger)] transition-colors hover:bg-[var(--wa-accent-soft)]/70"
                    >
                      <span>مسح جميع البيانات المحلية وإعادة الضبط</span>
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </>
                ) : (
                  <div className="space-y-3">
                    <p className="text-xs leading-relaxed text-[var(--wa-text)]">
                      {confirmClearTarget === 'history'
                        ? 'سيتم مسح سجل عمليات الآلة الحاسبة المحفوظ على هذا الجهاز.'
                        : confirmClearTarget === 'contacts'
                          ? 'سيتم مسح قائمة جهات الاتصال المحلية والأرقام المخزّنة مؤقتاً فقط (لن تُحذف محادثاتك).'
                          : 'سيتم مسح السجل وجهات الاتصال المحلية وإعادة تفضيلات الواجهة للافتراضي (لن تُحذف رسائلك السحابية المشفّرة).'}
                    </p>
                    <div className="flex gap-2">
                      <button
                        type="button"
                        onClick={() => handleExecuteClear(confirmClearTarget)}
                        className="h-9 flex-1 rounded-xl bg-[var(--wa-accent)] text-xs font-semibold text-white hover:bg-[var(--wa-accent-hover)]"
                      >
                        تأكيد المسح
                      </button>
                      <button
                        type="button"
                        onClick={() => setConfirmClearTarget(null)}
                        className="h-9 flex-1 rounded-xl bg-[var(--wa-input)] text-xs font-medium text-[var(--wa-text)] hover:bg-[var(--wa-hover)]"
                      >
                        إلغاء
                      </button>
                    </div>
                  </div>
                )}
              </div>
            </div>
          )}

          {/* ABOUT & SECURITY */}
          {page === 'about' && (
            <div className="space-y-4">
              <div className="flex flex-col items-center rounded-2xl border border-[var(--wa-border)] bg-[var(--wa-sidebar)] px-5 py-6 text-center">
                <div className="flex h-13 w-13 items-center justify-center rounded-2xl bg-[var(--wa-accent)]/15 text-[var(--wa-accent-text)]">
                  <ShieldCheck className="h-7 w-7" />
                </div>
                <h3 className="mt-3 text-base font-semibold text-[var(--wa-text)]">مراسلة مشفّرة بالكامل</h3>
                <p className="mt-1.5 max-w-xs text-xs leading-relaxed text-[var(--wa-text-sec)]">
                  تشفير محلي من طرف إلى طرف قبل مغادرة جهازك، بدون ربط بحسابات خارجية أو تخزين أرقام الهواتف كنص واضح.
                </p>
              </div>

              <div className="divide-y divide-[var(--wa-border)] overflow-hidden rounded-2xl border border-[var(--wa-border)] bg-[var(--wa-sidebar)] text-xs">
                <div className="flex items-center justify-between gap-3 px-4 py-3.5">
                  <span className="text-[var(--wa-text-sec)]">تبادل المفاتيح واشتقاقها</span>
                  <span dir="ltr" className="font-mono text-[var(--wa-accent-text)]">
                    ECDH P-256 · HKDF-SHA-256
                  </span>
                </div>
                <div className="flex items-center justify-between gap-3 px-4 py-3.5">
                  <span className="text-[var(--wa-text-sec)]">تشفير النصوص والصور والصوت</span>
                  <span dir="ltr" className="font-mono text-[var(--wa-accent-text)]">
                    AES-GCM-256
                  </span>
                </div>
                <div className="flex items-center justify-between gap-3 px-4 py-3.5">
                  <span className="text-[var(--wa-text-sec)]">حماية المكالمات المباشرة</span>
                  <span dir="ltr" className="font-mono text-[var(--wa-accent-text)]">
                    DTLS-SRTP + E2EE
                  </span>
                </div>
                <div className="flex items-center justify-between gap-3 px-4 py-3.5">
                  <span className="text-[var(--wa-text-sec)]">حماية الكود السري</span>
                  <span dir="ltr" className="font-mono text-[var(--wa-accent-text)]">
                    PBKDF2 (210k)
                  </span>
                </div>
                <div className="flex items-center justify-between gap-3 px-4 py-3.5">
                  <span className="text-[var(--wa-text-sec)]">تخزين مُعرّف الهاتف</span>
                  <span dir="ltr" className="font-mono text-[var(--wa-accent-text)]">
                    SHA-256 Hash
                  </span>
                </div>
              </div>
            </div>
          )}
        </div>
      </div>

      {wallpaperOpen && (
        <WallpaperPickerModal
          title="خلفية الدردشة الافتراضية"
          current={readGlobalWallpaper()}
          allowScopeToggle={false}
          onClose={() => setWallpaperOpen(false)}
          onSave={(cfg) => {
            writeGlobalWallpaper(cfg);
            if (identity?.phoneHash && cfg.mode === 'image' && cfg.value) {
              void saveLocalAsset({
                phoneHash: identity.phoneHash,
                category: 'wallpapers',
                mediaId: 'wallpaper_global',
                mime: 'image/webp',
                dataUrlOrBase64: cfg.value,
                pinned: true,
              });
            }
            window.dispatchEvent(new Event('calcnote-wallpaper-changed'));
            showToast('ok', 'تم تحديث خلفية الدردشة.');
          }}
        />
      )}
      {notifRationale && (
        <PermissionRationaleModal
          kind="notifications"
          permanentlyDenied={notifRationale.permanentlyDenied}
          onConfirm={() => {
            const mode = notifRationale.mode;
            setNotifRationale(null);
            void executeNativePushEnable(mode);
          }}
          onCancel={() => setNotifRationale(null)}
        />
      )}
    </div>
  );
};
