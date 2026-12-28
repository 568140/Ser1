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
  Info,
  KeyRound,
  Lock,
  LogOut,
  MessageSquare,
  Phone,
  Shield,
  ShieldCheck,
  Star,
  Trash2,
  X,
} from 'lucide-react';
import { isValidSecretExpression, normalizeSecretExpression } from '../crypto/e2ee';
import {
  clearAllSavedContacts,
  clearCalcHistory,
  clearLocalPhoneMap,
  DEFAULT_UI_SETTINGS,
  readLocalStorageStats,
} from '../services/localPrefs';
import { compressAvatarForE2ee } from '../utils/media';
import { formatPhoneDisplay } from '../utils/phone';
import { Avatar } from './Avatar';
import type {
  AppUiSettings,
  ChatFontSize,
  LocalIdentity,
  LocalStorageStats,
  UnlockTrigger,
} from '../types/appTypes';

type SettingsPage = 'menu' | 'profile' | 'privacy' | 'passcode' | 'chats' | 'calls' | 'storage' | 'about';

interface VaultSettingsModalProps {
  identity: LocalIdentity | null;
  keyFingerprint: string | null;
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
  onUpdateProfile: (updates: {
    displayName?: string;
    about?: string;
    avatarDataUrl?: string | null;
  }) => Promise<void>;
  onOpenStarred?: () => void;
  onLocalContactsCleared: () => void;
  onSwitchNumber: () => void;
}

const PRESET_ABOUTS = [
  'متاح على المراسلة المشفّرة',
  'متاح',
  'مشغول حالياً',
  'في العمل',
  'لا يمكنني التحدث الآن، راسلني فقط',
];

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
  chats: 'المحادثات والمظهر',
  calls: 'الإشعارات والمكالمات',
  storage: 'التخزين والبيانات',
  about: 'حول التطبيق والأمان',
};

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
  iconBg = 'bg-[#2A3942] text-[#AEBAC1]',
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
    className="flex w-full items-center gap-3 px-4 py-3.5 text-right transition-colors hover:bg-white/[0.04]"
  >
    <div className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-full ${iconBg}`}>
      {icon}
    </div>
    <div className="min-w-0 flex-1">
      <div className="text-[14px] font-medium text-[#E9EDEF]">{title}</div>
      {description && (
        <div className="mt-0.5 text-[11.5px] leading-snug text-[#8696A0]">{description}</div>
      )}
    </div>
    <span
      dir="ltr"
      aria-hidden="true"
      className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full p-0.5 transition-colors duration-200 ${
        checked ? 'bg-[#00A884]' : 'bg-[#3B4A54]'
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
    className="flex w-full items-center gap-3 px-4 py-3.5 text-right transition-colors hover:bg-white/[0.04]"
  >
    <div className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-full ${iconBg}`}>
      {icon}
    </div>
    <div className="min-w-0 flex-1">
      <div className="text-[14.5px] font-normal text-[#E9EDEF]">{title}</div>
      <div className="mt-0.5 truncate text-[12px] text-[#8696A0]">{description}</div>
    </div>
    <ChevronLeft className="h-4 w-4 shrink-0 text-[#8696A0]" />
  </button>
);

export const VaultSettingsModal: React.FC<VaultSettingsModalProps> = ({
  identity,
  keyFingerprint,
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
  onUpdateProfile,
  onOpenStarred,
  onLocalContactsCleared,
  onSwitchNumber,
}) => {
  const [page, setPage] = useState<SettingsPage>('menu');
  const [currentCode, setCurrentCode] = useState('');
  const [newCode, setNewCode] = useState('');
  const [confirmCode, setConfirmCode] = useState('');
  const [displayName, setDisplayName] = useState(identity?.displayName ?? '');
  const [aboutText, setAboutText] = useState(identity?.about ?? 'متاح على المراسلة المشفّرة');
  const [uploadingAvatar, setUploadingAvatar] = useState(false);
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
    setAboutText(identity?.about ?? 'متاح على المراسلة المشفّرة');
  }, [identity?.about]);

  useEffect(() => {
    if (page === 'storage') {
      setStats(readLocalStorageStats());
    }
  }, [page]);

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
    if (page === 'passcode') {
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

  const handleAvatarSelected = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setUploadingAvatar(true);
    try {
      const dataUrl = await compressAvatarForE2ee(file);
      await onUpdateProfile({ avatarDataUrl: dataUrl });
      showToast('ok', 'تم تحديث الصورة الشخصية بنجاح.');
    } catch (err) {
      showToast('err', err instanceof Error ? err.message : 'تعذر رفع الصورة الشخصية.');
    } finally {
      setUploadingAvatar(false);
      if (avatarInputRef.current) avatarInputRef.current.value = '';
    }
  };

  const handleRemoveAvatar = async () => {
    setUploadingAvatar(true);
    try {
      await onUpdateProfile({ avatarDataUrl: null });
      showToast('ok', 'تمت إزالة الصورة الشخصية.');
    } catch (err) {
      showToast('err', err instanceof Error ? err.message : 'تعذر إزالة الصورة.');
    } finally {
      setUploadingAvatar(false);
    }
  };

  const submitAbout = async (nextText?: string) => {
    const value = (nextText ?? aboutText).trim();
    try {
      await onUpdateProfile({ about: value });
      setAboutText(value);
      showToast('ok', 'تم تحديث الحالة بنجاح.');
    } catch (err) {
      showToast('err', err instanceof Error ? err.message : 'تعذر تحديث الحالة.');
    }
  };

  const handleExecuteClear = (target: 'history' | 'contacts' | 'all') => {
    if (target === 'history') {
      clearCalcHistory();
      showToast('ok', 'تم مسح سجل الآلة الحاسبة.');
    } else if (target === 'contacts') {
      clearAllSavedContacts();
      onLocalContactsCleared();
      showToast('ok', 'تم مسح جهات الاتصال المحفوظة محلياً.');
    } else {
      clearCalcHistory();
      clearAllSavedContacts();
      clearLocalPhoneMap();
      onLocalContactsCleared();
      onUpdateUiSettings(DEFAULT_UI_SETTINGS);
      showToast('ok', 'تم مسح البيانات المحلية وإعادة ضبط التفضيلات.');
    }
    setConfirmClearTarget(null);
    setStats(readLocalStorageStats());
  };

  const previewFontClass =
    FONT_SIZE_OPTIONS.find((opt) => opt.value === uiSettings.fontSize)?.sampleClass ?? 'text-sm';

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-black/75 backdrop-blur-xs sm:items-center sm:p-4 animate-view-in"
      onClick={onClose}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="flex h-dvh w-full flex-col overflow-hidden bg-[#111B21] sm:h-[650px] sm:max-h-[90dvh] sm:max-w-[460px] sm:rounded-2xl sm:border sm:border-[#2F3E46] sm:shadow-2xl sm:shadow-black/75"
      >
        {/* Top bar */}
        <header className="flex h-[59px] shrink-0 items-center justify-between border-b border-[#222E35] bg-[#202C33] px-3">
          <div className="flex min-w-0 items-center gap-1.5">
            {page !== 'menu' && (
              <button
                type="button"
                onClick={handleBack}
                aria-label="رجوع"
                className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-[#AEBAC1] transition-colors hover:bg-white/[0.08] hover:text-[#E9EDEF]"
              >
                <ArrowRight className="h-5 w-5" />
              </button>
            )}
            <h2 className="truncate px-1.5 text-[16px] font-medium text-[#E9EDEF]">
              {PAGE_TITLES[page]}
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="إغلاق الإعدادات"
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-[#8696A0] transition-colors hover:bg-white/[0.08] hover:text-[#E9EDEF]"
          >
            <X className="h-5 w-5" />
          </button>
        </header>

        {/* Scrollable body */}
        <div className="flex-1 overflow-y-auto px-4 py-4">
          {feedback && (
            <div
              className={`mb-3.5 flex items-center gap-2 rounded-lg border px-3.5 py-2.5 text-xs leading-relaxed ${
                feedback.type === 'ok'
                  ? 'border-[#00A884]/40 bg-[#0A332C] text-[#06CF9C]'
                  : 'border-[#F15C6D]/40 bg-[#F15C6D]/10 text-[#F15C6D]'
              }`}
            >
              {feedback.type === 'ok' ? (
                <Check className="h-3.5 w-3.5 shrink-0 text-[#00A884]" />
              ) : (
                <Info className="h-3.5 w-3.5 shrink-0 text-[#F15C6D]" />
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
                className="flex w-full items-center gap-3.5 rounded-xl bg-[#202C33] p-4 text-right transition-colors hover:bg-[#2A3942]"
              >
                {identity ? (
                  <Avatar
                    name={identity.displayName}
                    src={identity.avatarDataUrl}
                    size="lg"
                    className="h-14 w-14"
                  />
                ) : (
                  <div className="flex h-14 w-14 shrink-0 items-center justify-center rounded-full bg-[#005C4B] text-xl font-semibold text-[#E9EDEF]">
                    <Phone className="h-5 w-5" />
                  </div>
                )}
                <div className="min-w-0 flex-1">
                  <div className="truncate text-[16px] font-medium text-[#E9EDEF]">
                    {identity ? identity.displayName : 'لم يتم تفعيل رقم بعد'}
                  </div>
                  <div className="mt-0.5 truncate text-xs text-[#8696A0]">
                    {identity
                      ? identity.about?.trim() || 'متاح على المراسلة المشفّرة'
                      : 'اضغط هنا لعرض حالة الحساب'}
                  </div>
                </div>
                <ChevronLeft className="h-4 w-4 shrink-0 text-[#8696A0]" />
              </button>

              {/* Group 1: Privacy, Chats, Calls, Starred */}
              <div className="divide-y divide-[#222E35] overflow-hidden rounded-xl bg-[#202C33]">
                {onOpenStarred && (
                  <NavRow
                    icon={<Star className="h-[18px] w-[18px]" />}
                    iconBg="bg-[#FFD279]/15 text-[#FFD279]"
                    title="الرسائل المميزة بنجمة"
                    description={`${stats.starredMessagesCount} رسالة محفوظة`}
                    onClick={() => {
                      onClose();
                      onOpenStarred();
                    }}
                  />
                )}
                <NavRow
                  icon={<Shield className="h-[18px] w-[18px]" />}
                  iconBg="bg-[#00A884]/15 text-[#00A884]"
                  title="الخصوصية والأمان"
                  description="الكود السري، القفل التلقائي، مؤشرات القراءة"
                  onClick={() => navigateTo('privacy')}
                />
                <NavRow
                  icon={<MessageSquare className="h-[18px] w-[18px]" />}
                  iconBg="bg-[#06CF9C]/15 text-[#06CF9C]"
                  title="المحادثات والمظهر"
                  description="حجم الخط، الإرسال بزر Enter، نقاء الفقاعات"
                  onClick={() => navigateTo('chats')}
                />
                <NavRow
                  icon={<Bell className="h-[18px] w-[18px]" />}
                  iconBg="bg-[#53BDEB]/15 text-[#53BDEB]"
                  title="الإشعارات والمكالمات"
                  description="أصوات الرنين والتنبيهات، رقم الأمان"
                  onClick={() => navigateTo('calls')}
                />
              </div>

              {/* Group 2: Storage, About */}
              <div className="divide-y divide-[#222E35] overflow-hidden rounded-xl bg-[#202C33]">
                <NavRow
                  icon={<Database className="h-[18px] w-[18px]" />}
                  iconBg="bg-[#2A3942] text-[#AEBAC1]"
                  title="التخزين والبيانات"
                  description="سجل الآلة الحاسبة وجهات الاتصال المحلية"
                  onClick={() => navigateTo('storage')}
                />
                <NavRow
                  icon={<Info className="h-[18px] w-[18px]" />}
                  iconBg="bg-[#2A3942] text-[#AEBAC1]"
                  title="حول التطبيق والأمان"
                  description="تشفير ECDH P-256 و AES-GCM-256"
                  onClick={() => navigateTo('about')}
                />
              </div>

              {/* Quick lock row */}
              <button
                type="button"
                onClick={onLockNow}
                className="flex w-full items-center justify-center gap-2 rounded-xl bg-[#202C33] px-4 py-3.5 text-[14px] font-medium text-[#00A884] transition-colors hover:bg-[#2A3942]"
              >
                <Lock className="h-4 w-4" />
                <span>قفل والعودة للآلة الحاسبة</span>
              </button>
            </div>
          )}

          {/* PROFILE */}
          {page === 'profile' && (
            <div className="space-y-4">
              {identity ? (
                <>
                  <div className="flex flex-col items-center rounded-xl bg-[#202C33] px-5 py-6 text-center">
                    <input
                      ref={avatarInputRef}
                      type="file"
                      accept="image/jpeg,image/png,image/webp,image/gif"
                      onChange={(e) => void handleAvatarSelected(e)}
                      className="hidden"
                    />
                    <div className="relative">
                      <Avatar
                        name={identity.displayName}
                        src={identity.avatarDataUrl}
                        size="2xl"
                        className="ring-2 ring-[#00A884]/35 rounded-full"
                      />
                      <button
                        type="button"
                        disabled={uploadingAvatar || busy}
                        onClick={() => avatarInputRef.current?.click()}
                        aria-label="تغيير الصورة الشخصية"
                        title="تغيير الصورة الشخصية"
                        className="absolute bottom-0 right-0 flex h-9 w-9 items-center justify-center rounded-full bg-[#00A884] text-[#111B21] shadow-lg transition-transform hover:scale-105 hover:bg-[#06CF9C] disabled:opacity-60"
                      >
                        <Camera className="h-4 w-4" />
                      </button>
                    </div>
                    <div className="mt-3 text-base font-medium text-[#E9EDEF]">
                      {identity.displayName}
                    </div>
                    <div className="mt-2 flex items-center gap-2">
                      <button
                        type="button"
                        disabled={uploadingAvatar || busy}
                        onClick={() => avatarInputRef.current?.click()}
                        className="rounded-full bg-[#2A3942] px-3.5 py-1.5 text-xs font-medium text-[#00A884] hover:bg-[#364751] disabled:opacity-60"
                      >
                        {uploadingAvatar ? 'جارٍ الرفع...' : 'تغيير الصورة'}
                      </button>
                      {identity.avatarDataUrl && (
                        <button
                          type="button"
                          disabled={uploadingAvatar || busy}
                          onClick={() => void handleRemoveAvatar()}
                          className="rounded-full bg-[#2A3942] px-3.5 py-1.5 text-xs font-medium text-[#F15C6D] hover:bg-[#364751] disabled:opacity-60"
                        >
                          إزالة
                        </button>
                      )}
                    </div>
                  </div>

                  {/* Display name */}
                  <form
                    onSubmit={(e) => void submitDisplayName(e)}
                    className="rounded-xl bg-[#202C33] p-4"
                  >
                    <label
                      htmlFor="settings-display-name"
                      className="block text-xs font-medium text-[#00A884]"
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
                        className="h-10 flex-1 rounded-lg border border-[#2A3942] bg-[#111B21] px-3 text-sm text-[#E9EDEF] focus:border-[#00A884] focus:outline-none"
                      />
                      <button
                        type="submit"
                        disabled={busy}
                        className="h-10 rounded-full bg-[#00A884] px-5 text-xs font-semibold text-[#111B21] transition-colors hover:bg-[#06CF9C] disabled:opacity-60 whitespace-nowrap"
                      >
                        حفظ
                      </button>
                    </div>
                  </form>

                  {/* About / Bio */}
                  <div className="rounded-xl bg-[#202C33] p-4">
                    <label
                      htmlFor="settings-about-text"
                      className="block text-xs font-medium text-[#00A884]"
                    >
                      الحالة / نبذة عني
                    </label>
                    <div className="mt-2 flex gap-2">
                      <input
                        id="settings-about-text"
                        type="text"
                        maxLength={140}
                        value={aboutText}
                        onChange={(e) => setAboutText(e.target.value)}
                        placeholder="اكتب نبذة قصيرة تظهر لجهات اتصالك..."
                        className="h-10 flex-1 rounded-lg border border-[#2A3942] bg-[#111B21] px-3 text-sm text-[#E9EDEF] focus:border-[#00A884] focus:outline-none"
                      />
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => void submitAbout()}
                        className="h-10 rounded-full bg-[#00A884] px-5 text-xs font-semibold text-[#111B21] transition-colors hover:bg-[#06CF9C] disabled:opacity-60 whitespace-nowrap"
                      >
                        حفظ
                      </button>
                    </div>
                    <div className="mt-2.5 flex flex-wrap gap-1.5">
                      {PRESET_ABOUTS.map((preset) => (
                        <button
                          key={preset}
                          type="button"
                          onClick={() => void submitAbout(preset)}
                          className={`rounded-full px-2.5 py-1 text-[11px] transition-colors ${
                            aboutText === preset
                              ? 'bg-[#0A332C] text-[#00A884]'
                              : 'bg-[#111B21] text-[#8696A0] hover:text-[#E9EDEF]'
                          }`}
                        >
                          {preset}
                        </button>
                      ))}
                    </div>
                  </div>

                  {/* Phone number */}
                  <div className="rounded-xl bg-[#202C33] p-4">
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-medium text-[#00A884]">رقمك المفعّل</span>
                      <button
                        type="button"
                        onClick={() => setRevealPhoneInProfile((v) => !v)}
                        className="flex items-center gap-1 text-[11px] text-[#8696A0] hover:text-[#E9EDEF]"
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
                    <div className="mt-2 flex items-center justify-between gap-2 rounded-lg bg-[#111B21] px-3.5 py-2.5">
                      <span dir="ltr" className="font-mono text-sm text-[#E9EDEF] tabular-nums">
                        {revealPhoneInProfile
                          ? formatPhoneDisplay(identity.phoneNumber)
                          : '••• ••• ••••'}
                      </span>
                      <button
                        type="button"
                        onClick={() => void handleCopyText(identity.phoneNumber, 'phone')}
                        className="flex items-center gap-1.5 rounded-full bg-[#2A3942] px-3 py-1.5 text-xs font-medium text-[#E9EDEF] hover:bg-[#364751]"
                      >
                        {copiedPhone ? (
                          <>
                            <Check className="h-3.5 w-3.5 text-[#00A884]" />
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
                    <div className="rounded-xl bg-[#202C33] p-4">
                      <div className="flex items-center justify-between">
                        <div className="flex items-center gap-1.5 text-xs font-medium text-[#00A884]">
                          <ShieldCheck className="h-4 w-4" />
                          <span>بصمة المفتاح العام (ECDH P-256)</span>
                        </div>
                        <button
                          type="button"
                          onClick={() => void handleCopyText(keyFingerprint, 'fp')}
                          className="flex items-center gap-1 text-[11px] text-[#8696A0] hover:text-[#E9EDEF]"
                        >
                          {copiedFp ? (
                            <>
                              <Check className="h-3.5 w-3.5 text-[#00A884]" />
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
                        className="mt-2.5 rounded-lg bg-[#111B21] px-3 py-3 text-center font-mono text-[13px] tracking-[0.16em] text-[#06CF9C] tabular-nums"
                      >
                        {keyFingerprint}
                      </div>
                      <p className="mt-2 text-[11px] leading-relaxed text-[#8696A0]">
                        شارك هذه البصمة مع جهات اتصالك للتحقق من أصالة مفتاحك العام.
                      </p>
                    </div>
                  )}

                  {/* Switch number with inline confirmation */}
                  <div className="rounded-xl bg-[#202C33] p-4">
                    {!confirmSwitch ? (
                      <button
                        type="button"
                        onClick={() => setConfirmSwitch(true)}
                        className="flex w-full items-center justify-center gap-2 rounded-full border border-[#F15C6D]/30 bg-[#F15C6D]/10 py-2.5 text-xs font-medium text-[#F15C6D] transition-colors hover:bg-[#F15C6D]/20"
                      >
                        <LogOut className="h-4 w-4" />
                        <span>تبديل رقم الهاتف على هذا الجهاز</span>
                      </button>
                    ) : (
                      <div className="space-y-3">
                        <p className="text-xs leading-relaxed text-[#AEBAC1]">
                          هل تريد تبديل الرقم؟ ستبقى محادثاتك مشفّرة ومحفوظة ويمكنك استعادتها لاحقاً بنفس الرقم والكود السري.
                        </p>
                        <div className="flex gap-2">
                          <button
                            type="button"
                            onClick={onSwitchNumber}
                            className="h-9 flex-1 rounded-full bg-[#F15C6D] text-xs font-semibold text-[#111B21] hover:bg-[#ff6e7e]"
                          >
                            نعم، تبديل الرقم
                          </button>
                          <button
                            type="button"
                            onClick={() => setConfirmSwitch(false)}
                            className="h-9 flex-1 rounded-full bg-[#2A3942] text-xs font-medium text-[#E9EDEF] hover:bg-[#364751]"
                          >
                            إلغاء
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                </>
              ) : (
                <div className="rounded-xl bg-[#202C33] p-6 text-center text-sm text-[#8696A0]">
                  لم يتم تفعيل رقم هاتف بعد. أغلق الإعدادات وأضف رقمك مباشرة من قائمة المحادثات.
                </div>
              )}
            </div>
          )}

          {/* PRIVACY & SECURITY */}
          {page === 'privacy' && (
            <div className="space-y-4">
              {/* Passcode entry */}
              <div className="overflow-hidden rounded-xl bg-[#202C33]">
                <NavRow
                  icon={<KeyRound className="h-[18px] w-[18px]" />}
                  iconBg="bg-[#00A884]/15 text-[#00A884]"
                  title="تغيير الكود السري للآلة الحاسبة"
                  description="إعادة تغليف مفتاح التشفير دون فقدان الرسائل"
                  onClick={() => navigateTo('passcode')}
                />
              </div>

              {/* Unlock trigger & auto-lock */}
              <div className="divide-y divide-[#222E35] overflow-hidden rounded-xl bg-[#202C33]">
                <div className="p-4">
                  <div className="text-[13.5px] font-medium text-[#E9EDEF]">آلية الفتح في الآلة الحاسبة</div>
                  <div className="mt-2.5 grid grid-cols-2 gap-2">
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void handleTriggerChange('equals')}
                      className={`rounded-lg border px-3 py-2.5 text-right transition-colors ${
                        triggerMode === 'equals'
                          ? 'border-[#00A884] bg-[#0A332C] text-[#E9EDEF]'
                          : 'border-[#2A3942] bg-[#111B21] text-[#8696A0] hover:text-[#E9EDEF]'
                      }`}
                    >
                      <div className="text-xs font-semibold">ضغطة واحدة (=)</div>
                      <div className="mt-0.5 text-[11px] opacity-80">فتح فوري عند المطابقة</div>
                    </button>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void handleTriggerChange('double_equals')}
                      className={`rounded-lg border px-3 py-2.5 text-right transition-colors ${
                        triggerMode === 'double_equals'
                          ? 'border-[#00A884] bg-[#0A332C] text-[#E9EDEF]'
                          : 'border-[#2A3942] bg-[#111B21] text-[#8696A0] hover:text-[#E9EDEF]'
                      }`}
                    >
                      <div className="text-xs font-semibold">ضغطتان (==)</div>
                      <div className="mt-0.5 text-[11px] opacity-80">ناتج للتمويه أولاً</div>
                    </button>
                  </div>
                </div>

                <div className="flex items-center justify-between gap-3 px-4 py-3.5">
                  <div className="min-w-0">
                    <div className="text-[14px] font-medium text-[#E9EDEF]">
                      القفل التلقائي عند الخمول
                    </div>
                    <div className="mt-0.5 text-[11.5px] text-[#8696A0]">
                      يتوقف مؤقتاً أثناء المكالمات النشطة
                    </div>
                  </div>
                  <select
                    aria-label="القفل التلقائي عند الخمول"
                    disabled={busy}
                    value={autoLockMinutes}
                    onChange={(e) => void handleAutoLockChange(Number(e.target.value))}
                    className="h-9 shrink-0 rounded-lg border border-[#2A3942] bg-[#111B21] px-2.5 text-xs text-[#E9EDEF] focus:border-[#00A884] focus:outline-none"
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
              <div className="divide-y divide-[#222E35] overflow-hidden rounded-xl bg-[#202C33]">
                <SwitchRow
                  icon={<Lock className="h-[17px] w-[17px]" />}
                  iconBg="bg-[#00A884]/15 text-[#00A884]"
                  title="القفل الفوري عند إخفاء التطبيق"
                  description="يقفل تلقائياً عند مغادرة التبويب (ما عدا أثناء المكالمات)"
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
                  iconBg="bg-[#53BDEB]/15 text-[#53BDEB]"
                  title="مؤشرات القراءة (الصحّين الزرق)"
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
              <div className="flex items-start gap-2.5 rounded-xl bg-[#202C33] p-3.5 text-xs leading-relaxed text-[#8696A0]">
                <KeyRound className="mt-0.5 h-4 w-4 shrink-0 text-[#00A884]" />
                <p>
                  عند تغيير الكود السري يُعاد تغليف مفتاح التشفير الخاص برقمك تلقائياً دون فقدان رسائلك السابقة.
                </p>
              </div>

              <div className="space-y-3.5 rounded-xl bg-[#202C33] p-4">
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between">
                    <label htmlFor="cur-code" className="text-xs font-medium text-[#AEBAC1]">
                      الكود السري الحالي
                    </label>
                    <div className="flex items-center gap-1" dir="ltr">
                      {OP_CHIPS.map((op) => (
                        <button
                          key={op}
                          type="button"
                          onClick={() => appendOp(op, 'current')}
                          className="rounded-md bg-[#2A3942] px-2 py-0.5 font-mono text-xs text-[#00A884] hover:bg-[#364751]"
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
                    className="h-11 w-full rounded-lg border border-[#2A3942] bg-[#111B21] px-3.5 font-mono text-sm text-[#E9EDEF] placeholder:text-[#667781] focus:border-[#00A884] focus:outline-none"
                  />
                </div>

                <div className="space-y-1.5">
                  <div className="flex items-center justify-between">
                    <label htmlFor="new-code" className="text-xs font-medium text-[#AEBAC1]">
                      الكود السري الجديد
                    </label>
                    <div className="flex items-center gap-1" dir="ltr">
                      {OP_CHIPS.map((op) => (
                        <button
                          key={op}
                          type="button"
                          onClick={() => appendOp(op, 'new')}
                          className="rounded-md bg-[#2A3942] px-2 py-0.5 font-mono text-xs text-[#00A884] hover:bg-[#364751]"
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
                    className="h-11 w-full rounded-lg border border-[#2A3942] bg-[#111B21] px-3.5 font-mono text-sm text-[#E9EDEF] placeholder:text-[#667781] focus:border-[#00A884] focus:outline-none tabular-nums"
                  />
                </div>

                <div className="space-y-1.5">
                  <label htmlFor="cfm-code" className="block text-xs font-medium text-[#AEBAC1]">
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
                    className="h-11 w-full rounded-lg border border-[#2A3942] bg-[#111B21] px-3.5 font-mono text-sm text-[#E9EDEF] placeholder:text-[#667781] focus:border-[#00A884] focus:outline-none tabular-nums"
                  />
                </div>
              </div>

              <button
                type="submit"
                disabled={busy}
                className="flex h-11 w-full items-center justify-center rounded-full bg-[#00A884] text-sm font-semibold text-[#111B21] transition-colors hover:bg-[#06CF9C] disabled:opacity-60"
              >
                {busy ? 'جارٍ التحديث...' : 'حفظ الكود الجديد'}
              </button>
            </form>
          )}

          {/* CHATS & APPEARANCE */}
          {page === 'chats' && (
            <div className="space-y-4">
              {/* Font size + live WhatsApp bubble preview */}
              <div className="rounded-xl bg-[#202C33] p-4">
                <div className="text-[14px] font-medium text-[#E9EDEF]">حجم خط الرسائل</div>
                <div className="mt-3 grid grid-cols-3 gap-1.5 rounded-lg bg-[#111B21] p-1">
                  {FONT_SIZE_OPTIONS.map((opt) => (
                    <button
                      key={opt.value}
                      type="button"
                      onClick={() => handleInstantUiChange({ fontSize: opt.value })}
                      className={`h-9 rounded-md text-xs font-medium transition-colors ${
                        uiSettings.fontSize === opt.value
                          ? 'bg-[#0A332C] text-[#00A884]'
                          : 'text-[#8696A0] hover:text-[#E9EDEF]'
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>

                {/* Live WhatsApp wallpaper bubble preview */}
                <div className="wa-chat-wallpaper mt-3.5 space-y-2 rounded-lg p-3">
                  <div className="flex justify-end">
                    <div className="wa-bubble-shadow max-w-[85%] rounded-[8px] rounded-tl-none bg-[#202C33] px-3 py-1.5 text-[#E9EDEF]">
                      <p className={`${previewFontClass} leading-relaxed`}>
                        مرحباً، هذا مثال لحجم الخط في الرسائل.
                      </p>
                    </div>
                  </div>
                  <div className="flex justify-start">
                    <div className="wa-bubble-shadow max-w-[85%] rounded-[8px] rounded-tr-none bg-[#005C4B] px-3 py-1.5 text-[#E9EDEF]">
                      <p className={`${previewFontClass} leading-relaxed`}>
                        ممتاز، واضح ومريح للعين.
                      </p>
                    </div>
                  </div>
                </div>
              </div>

              {/* Composer & bubble cleanliness toggles */}
              <div className="divide-y divide-[#222E35] overflow-hidden rounded-xl bg-[#202C33]">
                <SwitchRow
                  icon={<MessageSquare className="h-[17px] w-[17px]" />}
                  iconBg="bg-[#00A884]/15 text-[#00A884]"
                  title="الإرسال بزر Enter"
                  description="عند التعطيل ينشئ Enter سطراً جديداً ويُرسل بالزر فقط"
                  checked={uiSettings.sendOnEnter}
                  onChange={(next) => handleInstantUiChange({ sendOnEnter: next })}
                />
                <SwitchRow
                  icon={<Eye className="h-[17px] w-[17px]" />}
                  title="إظهار زر معاينة التشفير على الرسائل"
                  description="عند التعطيل تبدو الفقاعات نقية وبسيطة تماماً مثل واتساب"
                  checked={uiSettings.showCipherInspectButton}
                  onChange={(next) => handleInstantUiChange({ showCipherInspectButton: next })}
                />
              </div>
            </div>
          )}

          {/* NOTIFICATIONS & CALLS */}
          {page === 'calls' && (
            <div className="space-y-4">
              <div className="divide-y divide-[#222E35] overflow-hidden rounded-xl bg-[#202C33]">
                <SwitchRow
                  icon={<Bell className="h-[17px] w-[17px]" />}
                  iconBg="bg-[#53BDEB]/15 text-[#53BDEB]"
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
                  icon={<ShieldCheck className="h-[17px] w-[17px]" />}
                  iconBg="bg-[#00A884]/15 text-[#00A884]"
                  title="إظهار رقم الأمان أثناء المكالمات"
                  description="يعرض بصمة التحقق أعلى شاشة الاتصال الصوتي والمرئي"
                  checked={uiSettings.showSafetyNumberInCall}
                  onChange={(next) => handleInstantUiChange({ showSafetyNumberInCall: next })}
                />
              </div>

              {/* Clean WebRTC readiness note */}
              <div className="rounded-xl bg-[#202C33] p-4">
                <div className="flex items-center gap-2 text-xs font-medium text-[#E9EDEF]">
                  <Phone className="h-4 w-4 text-[#00A884]" />
                  <span>حالة الاتصال المباشر (WebRTC)</span>
                </div>
                <p className="mt-2 text-xs leading-relaxed text-[#8696A0]">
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
              <div className="divide-y divide-[#222E35] overflow-hidden rounded-xl bg-[#202C33]">
                <div className="flex items-center justify-between px-4 py-3.5 text-sm">
                  <span className="text-[#AEBAC1]">جهات الاتصال المحفوظة محلياً</span>
                  <span className="font-mono text-xs text-[#E9EDEF] tabular-nums">
                    {stats.savedContactsCount}
                  </span>
                </div>
                <div className="flex items-center justify-between px-4 py-3.5 text-sm">
                  <span className="text-[#AEBAC1]">الأرقام المخزّنة مؤقتاً</span>
                  <span className="font-mono text-xs text-[#E9EDEF] tabular-nums">
                    {stats.cachedPhonesCount}
                  </span>
                </div>
                <div className="flex items-center justify-between px-4 py-3.5 text-sm">
                  <span className="text-[#AEBAC1]">سجل عمليات الآلة الحاسبة</span>
                  <span className="font-mono text-xs text-[#E9EDEF] tabular-nums">
                    {stats.calcHistoryCount}
                  </span>
                </div>
              </div>

              <div className="space-y-2.5 rounded-xl bg-[#202C33] p-4">
                {confirmClearTarget === null ? (
                  <>
                    <button
                      type="button"
                      onClick={() => setConfirmClearTarget('history')}
                      className="flex h-10 w-full items-center justify-between rounded-lg bg-[#111B21] px-3.5 text-xs font-medium text-[#AEBAC1] transition-colors hover:bg-[#2A3942] hover:text-[#E9EDEF]"
                    >
                      <span>مسح سجل الآلة الحاسبة</span>
                      <Trash2 className="h-3.5 w-3.5 text-[#8696A0]" />
                    </button>
                    <button
                      type="button"
                      onClick={() => setConfirmClearTarget('contacts')}
                      className="flex h-10 w-full items-center justify-between rounded-lg bg-[#111B21] px-3.5 text-xs font-medium text-[#AEBAC1] transition-colors hover:bg-[#2A3942] hover:text-[#E9EDEF]"
                    >
                      <span>مسح جهات الاتصال المحفوظة محلياً</span>
                      <Trash2 className="h-3.5 w-3.5 text-[#8696A0]" />
                    </button>
                    <button
                      type="button"
                      onClick={() => setConfirmClearTarget('all')}
                      className="flex h-10 w-full items-center justify-between rounded-lg border border-[#F15C6D]/30 bg-[#F15C6D]/10 px-3.5 text-xs font-medium text-[#F15C6D] transition-colors hover:bg-[#F15C6D]/20"
                    >
                      <span>مسح جميع البيانات المحلية وإعادة الضبط</span>
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </>
                ) : (
                  <div className="space-y-3">
                    <p className="text-xs leading-relaxed text-[#AEBAC1]">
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
                        className="h-9 flex-1 rounded-full bg-[#F15C6D] text-xs font-semibold text-[#111B21] hover:bg-[#ff6e7e]"
                      >
                        تأكيد المسح
                      </button>
                      <button
                        type="button"
                        onClick={() => setConfirmClearTarget(null)}
                        className="h-9 flex-1 rounded-full bg-[#2A3942] text-xs font-medium text-[#E9EDEF] hover:bg-[#364751]"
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
              <div className="flex flex-col items-center rounded-xl bg-[#202C33] px-5 py-6 text-center">
                <div className="flex h-14 w-14 items-center justify-center rounded-full bg-[#00A884]/15 text-[#00A884]">
                  <ShieldCheck className="h-7 w-7" />
                </div>
                <h3 className="mt-3 text-base font-medium text-[#E9EDEF]">مراسلة مشفّرة بالكامل</h3>
                <p className="mt-1.5 max-w-xs text-xs leading-relaxed text-[#8696A0]">
                  تشفير محلي من طرف إلى طرف قبل مغادرة جهازك، بدون ربط بحسابات خارجية أو تخزين أرقام الهواتف كنص واضح.
                </p>
              </div>

              <div className="divide-y divide-[#222E35] overflow-hidden rounded-xl bg-[#202C33] text-xs">
                <div className="flex items-center justify-between gap-3 px-4 py-3.5">
                  <span className="text-[#8696A0]">تبادل المفاتيح واشتقاقها</span>
                  <span dir="ltr" className="font-mono text-[#06CF9C]">
                    ECDH P-256 · HKDF-SHA-256
                  </span>
                </div>
                <div className="flex items-center justify-between gap-3 px-4 py-3.5">
                  <span className="text-[#8696A0]">تشفير النصوص والصور والصوت</span>
                  <span dir="ltr" className="font-mono text-[#06CF9C]">
                    AES-GCM-256
                  </span>
                </div>
                <div className="flex items-center justify-between gap-3 px-4 py-3.5">
                  <span className="text-[#8696A0]">حماية المكالمات المباشرة</span>
                  <span dir="ltr" className="font-mono text-[#06CF9C]">
                    DTLS-SRTP + E2EE
                  </span>
                </div>
                <div className="flex items-center justify-between gap-3 px-4 py-3.5">
                  <span className="text-[#8696A0]">حماية الكود السري</span>
                  <span dir="ltr" className="font-mono text-[#06CF9C]">
                    PBKDF2 (210k)
                  </span>
                </div>
                <div className="flex items-center justify-between gap-3 px-4 py-3.5">
                  <span className="text-[#8696A0]">تخزين مُعرّف الهاتف</span>
                  <span dir="ltr" className="font-mono text-[#06CF9C]">
                    SHA-256 Hash
                  </span>
                </div>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
