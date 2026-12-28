import { useCallback, useEffect, useRef, useState } from 'react';
import { ErrorBoundary } from './components/ErrorBoundary';
import { CalculatorView } from './components/CalculatorView';
import { VaultWorkspace } from './components/VaultWorkspace';
import { VaultSettingsModal } from './components/VaultSettingsModal';
import {
  generateIdentityKeyPair,
  hashSecretCode,
  matchesFactoryDefaultCode,
  unwrapPrivateKey,
  verifySecretCode,
  wrapPrivateKey,
} from './crypto/e2ee';
import {
  createPhoneAccount,
  ensureSelfConversation,
  fetchPhoneAccountByHash,
  lookupPhoneByE164,
  subscribeConversations,
  updatePhoneAccountPrefs,
  updatePhoneAccountSecurity,
  updatePresenceLastSeen,
  updateProfileEverywhere,
} from './services/firestoreService';
import {
  readAppUiSettings,
  readLocalPrefs,
  writeAppUiSettings,
  writeLocalPrefs,
} from './services/localPrefs';
import { callTonePlayer } from './utils/ringtone';
import {
  APP_LIMITS,
  type AppUiSettings,
  type LocalCalculatorPrefs,
  type LocalIdentity,
  type PhoneAccountDoc,
  type ThreadRecord,
  type UnlockTrigger,
} from './types/appTypes';

function VaultApp() {
  const [localPrefs, setLocalPrefs] = useState<LocalCalculatorPrefs>(() => readLocalPrefs());
  const [uiSettings, setUiSettings] = useState<AppUiSettings>(() => readAppUiSettings());
  const [contactsVersion, setContactsVersion] = useState<number>(0);
  const [isUnlocked, setIsUnlocked] = useState<boolean>(false);

  const [identity, setIdentity] = useState<LocalIdentity | null>(null);
  const [accountDoc, setAccountDoc] = useState<PhoneAccountDoc | null>(null);
  const [privateKey, setPrivateKey] = useState<CryptoKey | null>(null);
  const [conversations, setConversations] = useState<ThreadRecord[]>([]);

  const [activating, setActivating] = useState<boolean>(false);
  const [activationError, setActivationError] = useState<string | null>(null);
  const [needsUnlockCodeForPhone, setNeedsUnlockCodeForPhone] = useState<string | null>(null);

  const [settingsOpen, setSettingsOpen] = useState<boolean>(false);
  const [starredRequestTick, setStarredRequestTick] = useState<number>(0);
  const [busy, setBusy] = useState<boolean>(false);
  const [syncError, setSyncError] = useState<string | null>(null);
  const [isCallActive, setIsCallActive] = useState<boolean>(false);

  const enteredCodeRef = useRef<string>('');
  const idleTimerRef = useRef<number | null>(null);

  useEffect(() => {
    callTonePlayer.setEnabled(uiSettings.enableSounds);
  }, [uiSettings.enableSounds]);

  const handleUpdateUiSettings = useCallback((patch: Partial<AppUiSettings>) => {
    setUiSettings((prev) => {
      const next: AppUiSettings = { ...prev, ...patch };
      writeAppUiSettings(next);
      callTonePlayer.setEnabled(next.enableSounds);
      return next;
    });
  }, []);

  const persistPrefs = useCallback((next: LocalCalculatorPrefs) => {
    setLocalPrefs(next);
    writeLocalPrefs(next);
  }, []);

  const lockVault = useCallback(() => {
    setIsUnlocked(false);
    setSettingsOpen(false);
    setPrivateKey(null);
    setConversations([]);
    setActivationError(null);
    setSyncError(null);
    setIsCallActive(false);
    setNeedsUnlockCodeForPhone(null);
    enteredCodeRef.current = '';
    if (idleTimerRef.current !== null) {
      window.clearTimeout(idleTimerRef.current);
      idleTimerRef.current = null;
    }
  }, []);

  // Load saved phone identity seamlessly after calculator unlock (zero Google gate!)
  useEffect(() => {
    if (!isUnlocked) return;
    if (!localPrefs.activePhoneHash || !localPrefs.activePhoneNumber) {
      setIdentity(null);
      setAccountDoc(null);
      setPrivateKey(null);
      return;
    }

    let cancelled = false;
    (async () => {
      try {
        const docData = await fetchPhoneAccountByHash(localPrefs.activePhoneHash!);
        if (cancelled) return;
        if (!docData) {
          // Account was removed or not found remotely; let user re-activate cleanly
          setIdentity(null);
          setAccountDoc(null);
          setPrivateKey(null);
          return;
        }

        const codeCandidate = enteredCodeRef.current;
        if (!codeCandidate) return;

        const ok = await verifySecretCode(
          codeCandidate,
          docData.pinHash,
          docData.pinSalt,
          docData.pinIterations,
        );
        if (!ok) {
          setNeedsUnlockCodeForPhone(localPrefs.activePhoneNumber!);
          setAccountDoc(docData);
          setIdentity(null);
          setPrivateKey(null);
          return;
        }

        const unwrapped = await unwrapPrivateKey(
          docData.wrappedPrivateKey,
          docData.wrapIv,
          docData.wrapSalt,
          codeCandidate,
          docData.pinIterations,
        );
        if (cancelled) return;

        setAccountDoc(docData);
        setIdentity({
          phoneNumber: localPrefs.activePhoneNumber!,
          phoneHash: docData.phoneHash,
          displayName: docData.displayName,
          about: docData.about,
          avatarDataUrl: docData.avatarDataUrl,
        });
        setPrivateKey(unwrapped);
        setNeedsUnlockCodeForPhone(null);

        persistPrefs({
          hasCustomCode: true,
          pinHash: docData.pinHash,
          pinSalt: docData.pinSalt,
          pinIterations: docData.pinIterations,
          triggerMode: docData.triggerMode,
          autoLockMinutes: docData.autoLockMinutes,
          activePhoneNumber: localPrefs.activePhoneNumber,
          activePhoneHash: docData.phoneHash,
          activeDisplayName: docData.displayName,
        });

        await ensureSelfConversation({
          phoneHash: docData.phoneHash,
          displayName: docData.displayName,
          about: docData.about,
          avatarDataUrl: docData.avatarDataUrl,
          publicKeySpki: docData.publicKeySpki,
          keyFingerprint: docData.keyFingerprint,
        });
      } catch (err) {
        if (!cancelled) {
          setActivationError(
            err instanceof Error ? err.message : 'تعذر تحميل بيانات الرقم.',
          );
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [isUnlocked, localPrefs.activePhoneHash, localPrefs.activePhoneNumber, persistPrefs]);

  // Live conversation subscription when unlocked and phone activated
  useEffect(() => {
    if (!isUnlocked || !identity || !privateKey) return;
    setSyncError(null);
    const unsub = subscribeConversations(
      identity.phoneHash,
      (items) => {
        setSyncError(null);
        setConversations(items);
      },
      (err) => {
        setSyncError(
          err.message
            ? `تعذر مزامنة المحادثات: ${err.message}`
            : 'تعذر مزامنة المحادثات في الوقت الفعلي.',
        );
      },
    );
    return unsub;
  }, [isUnlocked, identity?.phoneHash, privateKey]);

  // Lightweight online presence heartbeat (only while unlocked & visible, every 60s)
  useEffect(() => {
    if (!isUnlocked || !identity?.phoneHash) return;
    const ping = () => {
      if (document.visibilityState === 'visible') {
        void updatePresenceLastSeen(identity.phoneHash);
      }
    };
    ping();
    const id = window.setInterval(ping, 60000);
    document.addEventListener('visibilitychange', ping);
    return () => {
      window.clearInterval(id);
      document.removeEventListener('visibilitychange', ping);
    };
  }, [isUnlocked, identity?.phoneHash]);

  // Auto-lock inactivity timer inside unlocked messaging list (paused during live calls)
  useEffect(() => {
    if (!isUnlocked || localPrefs.autoLockMinutes <= 0 || isCallActive) return;
    const resetTimer = () => {
      if (idleTimerRef.current !== null) window.clearTimeout(idleTimerRef.current);
      idleTimerRef.current = window.setTimeout(
        () => lockVault(),
        localPrefs.autoLockMinutes * 60 * 1000,
      );
    };
    resetTimer();
    const events: Array<keyof WindowEventMap> = ['pointerdown', 'keydown', 'scroll'];
    events.forEach((evt) => window.addEventListener(evt, resetTimer, { passive: true }));
    return () => {
      if (idleTimerRef.current !== null) window.clearTimeout(idleTimerRef.current);
      events.forEach((evt) => window.removeEventListener(evt, resetTimer));
    };
  }, [isUnlocked, isCallActive, localPrefs.autoLockMinutes, lockVault]);

  // Optional immediate lock when leaving the tab/app (paused during live calls)
  useEffect(() => {
    if (!isUnlocked || !uiSettings.lockOnHide || isCallActive) return;
    const handleVisibility = () => {
      if (document.visibilityState === 'hidden') {
        lockVault();
      }
    };
    document.addEventListener('visibilitychange', handleVisibility);
    return () => document.removeEventListener('visibilitychange', handleVisibility);
  }, [isUnlocked, isCallActive, uiSettings.lockOnHide, lockVault]);

  // Verify secret code from the calculator -> opens messaging list immediately
  const handleAttemptUnlock = useCallback(
    async (expression: string): Promise<boolean> => {
      let matched = false;
      if (localPrefs.hasCustomCode && localPrefs.pinHash && localPrefs.pinSalt) {
        matched = await verifySecretCode(
          expression,
          localPrefs.pinHash,
          localPrefs.pinSalt,
          localPrefs.pinIterations ?? APP_LIMITS.pbkdf2Rounds,
        );
      } else {
        matched = await matchesFactoryDefaultCode(expression);
      }

      if (matched) {
        enteredCodeRef.current = expression;
        setActivationError(null);
        setIsUnlocked(true);
        return true;
      }
      return false;
    },
    [localPrefs],
  );

  // Activate a phone number directly inside the messaging list (no OTP, no Google!)
  const handleActivatePhone = useCallback(
    async (params: { displayName: string; phoneE164: string; unlockCode?: string }) => {
      setActivating(true);
      setActivationError(null);
      try {
        const { phoneHash, account: existing } = await lookupPhoneByE164(params.phoneE164);
        const secretExpr = params.unlockCode || enteredCodeRef.current;

        if (!secretExpr) {
          throw new Error('يرجى قفل التطبيق وفتحه بالكود السري أولاً.');
        }

        if (existing) {
          // Phone already exists: verify using secret code to unlock seamlessly across devices
          const valid = await verifySecretCode(
            secretExpr,
            existing.pinHash,
            existing.pinSalt,
            existing.pinIterations,
          );
          if (!valid) {
            setNeedsUnlockCodeForPhone(params.phoneE164);
            setActivationError(
              params.unlockCode ? 'الكود السري غير صحيح لهذا الرقم.' : null,
            );
            return;
          }
          const unwrapped = await unwrapPrivateKey(
            existing.wrappedPrivateKey,
            existing.wrapIv,
            existing.wrapSalt,
            secretExpr,
            existing.pinIterations,
          );
          enteredCodeRef.current = secretExpr;
          setAccountDoc(existing);
          setIdentity({
            phoneNumber: params.phoneE164,
            phoneHash: existing.phoneHash,
            displayName: existing.displayName,
            about: existing.about,
            avatarDataUrl: existing.avatarDataUrl,
          });
          setPrivateKey(unwrapped);
          setNeedsUnlockCodeForPhone(null);
          persistPrefs({
            hasCustomCode: true,
            pinHash: existing.pinHash,
            pinSalt: existing.pinSalt,
            pinIterations: existing.pinIterations,
            triggerMode: existing.triggerMode,
            autoLockMinutes: existing.autoLockMinutes,
            activePhoneNumber: params.phoneE164,
            activePhoneHash: existing.phoneHash,
            activeDisplayName: existing.displayName,
          });
          await ensureSelfConversation({
            phoneHash: existing.phoneHash,
            displayName: existing.displayName,
            about: existing.about,
            avatarDataUrl: existing.avatarDataUrl,
            publicKeySpki: existing.publicKeySpki,
            keyFingerprint: existing.keyFingerprint,
          });
          return;
        }

        // Brand-new phone number: generate ECDH key pair and activate immediately!
        const keys = await generateIdentityKeyPair();
        const pinData = await hashSecretCode(secretExpr);
        const wrapped = await wrapPrivateKey(keys.privateKey, secretExpr, pinData.iterations);

        const created = await createPhoneAccount({
          phoneHash,
          displayName: params.displayName,
          publicKeySpki: keys.publicKeySpki,
          keyFingerprint: keys.keyFingerprint,
          pinHash: pinData.hash,
          pinSalt: pinData.salt,
          pinIterations: pinData.iterations,
          wrappedPrivateKey: wrapped.wrappedPrivateKey,
          wrapIv: wrapped.wrapIv,
          wrapSalt: wrapped.wrapSalt,
          triggerMode: localPrefs.triggerMode,
          autoLockMinutes: localPrefs.autoLockMinutes,
        });

        setAccountDoc(created);
        setIdentity({
          phoneNumber: params.phoneE164,
          phoneHash,
          displayName: created.displayName,
          about: created.about,
          avatarDataUrl: created.avatarDataUrl,
        });
        setPrivateKey(keys.privateKey);
        setNeedsUnlockCodeForPhone(null);
        persistPrefs({
          hasCustomCode: true,
          pinHash: pinData.hash,
          pinSalt: pinData.salt,
          pinIterations: pinData.iterations,
          triggerMode: localPrefs.triggerMode,
          autoLockMinutes: localPrefs.autoLockMinutes,
          activePhoneNumber: params.phoneE164,
          activePhoneHash: phoneHash,
          activeDisplayName: created.displayName,
        });
      } catch (err) {
        setActivationError(err instanceof Error ? err.message : 'تعذر تفعيل الرقم.');
      } finally {
        setActivating(false);
      }
    },
    [localPrefs.autoLockMinutes, localPrefs.triggerMode, persistPrefs],
  );

  // Change calculator secret code (works even before phone activation, and re-wraps key when active!)
  const handleChangeSecretCode = useCallback(
    async (currentCode: string, newCode: string) => {
      setBusy(true);
      try {
        // Verify current code
        let ok = false;
        if (localPrefs.hasCustomCode && localPrefs.pinHash && localPrefs.pinSalt) {
          ok = await verifySecretCode(
            currentCode,
            localPrefs.pinHash,
            localPrefs.pinSalt,
            localPrefs.pinIterations ?? APP_LIMITS.pbkdf2Rounds,
          );
        } else {
          ok = await matchesFactoryDefaultCode(currentCode);
        }
        if (!ok) {
          throw new Error('الكود السري الحالي غير صحيح.');
        }

        const newPin = await hashSecretCode(newCode);

        if (identity && accountDoc && privateKey) {
          const rewrapped = await wrapPrivateKey(privateKey, newCode, newPin.iterations);
          await updatePhoneAccountSecurity(identity.phoneHash, {
            pinHash: newPin.hash,
            pinSalt: newPin.salt,
            pinIterations: newPin.iterations,
            wrappedPrivateKey: rewrapped.wrappedPrivateKey,
            wrapIv: rewrapped.wrapIv,
            wrapSalt: rewrapped.wrapSalt,
            triggerMode: localPrefs.triggerMode,
            autoLockMinutes: localPrefs.autoLockMinutes,
          });
          setAccountDoc({
            ...accountDoc,
            pinHash: newPin.hash,
            pinSalt: newPin.salt,
            pinIterations: newPin.iterations,
            wrappedPrivateKey: rewrapped.wrappedPrivateKey,
            wrapIv: rewrapped.wrapIv,
            wrapSalt: rewrapped.wrapSalt,
          });
        }

        enteredCodeRef.current = newCode;
        persistPrefs({
          ...localPrefs,
          hasCustomCode: true,
          pinHash: newPin.hash,
          pinSalt: newPin.salt,
          pinIterations: newPin.iterations,
        });
      } finally {
        setBusy(false);
      }
    },
    [accountDoc, identity, localPrefs, persistPrefs, privateKey],
  );

  const handleUpdatePreferences = useCallback(
    async (triggerMode: UnlockTrigger, autoLockMinutes: number) => {
      setBusy(true);
      try {
        if (identity && accountDoc) {
          await updatePhoneAccountPrefs(identity.phoneHash, triggerMode, autoLockMinutes);
          setAccountDoc({
            ...accountDoc,
            triggerMode,
            autoLockMinutes,
          });
        }
        persistPrefs({
          ...localPrefs,
          triggerMode,
          autoLockMinutes,
        });
      } finally {
        setBusy(false);
      }
    },
    [accountDoc, identity, localPrefs, persistPrefs],
  );

  const handleUpdateProfile = useCallback(
    async (updates: {
      displayName?: string;
      about?: string;
      avatarDataUrl?: string | null;
    }) => {
      if (!identity) return;
      setBusy(true);
      try {
        const res = await updateProfileEverywhere({
          phoneHash: identity.phoneHash,
          displayName: updates.displayName,
          about: updates.about,
          avatarDataUrl: updates.avatarDataUrl,
          conversations,
        });
        setIdentity((prev) =>
          prev
            ? {
                ...prev,
                displayName: res.displayName ?? prev.displayName,
                about: res.about !== undefined ? res.about : prev.about,
                avatarDataUrl:
                  res.avatarDataUrl !== undefined ? res.avatarDataUrl : prev.avatarDataUrl,
              }
            : prev,
        );
        if (accountDoc) {
          setAccountDoc({
            ...accountDoc,
            displayName: res.displayName ?? accountDoc.displayName,
            about: res.about !== undefined ? res.about : accountDoc.about,
            avatarDataUrl:
              res.avatarDataUrl !== undefined ? res.avatarDataUrl : accountDoc.avatarDataUrl,
          });
        }
        if (res.displayName) {
          persistPrefs({ ...localPrefs, activeDisplayName: res.displayName });
        }
      } finally {
        setBusy(false);
      }
    },
    [accountDoc, conversations, identity, localPrefs, persistPrefs],
  );

  const handleUpdateDisplayName = useCallback(
    async (newName: string) => {
      await handleUpdateProfile({ displayName: newName });
    },
    [handleUpdateProfile],
  );

  const handleSwitchNumber = useCallback(() => {
    setSettingsOpen(false);
    setIdentity(null);
    setAccountDoc(null);
    setPrivateKey(null);
    setConversations([]);
    setSyncError(null);
    setNeedsUnlockCodeForPhone(null);
    setActivationError(null);
    persistPrefs({
      ...localPrefs,
      activePhoneNumber: undefined,
      activePhoneHash: undefined,
      activeDisplayName: undefined,
    });
  }, [localPrefs, persistPrefs]);

  if (!isUnlocked) {
    return (
      <CalculatorView
        triggerMode={localPrefs.triggerMode}
        onAttemptUnlock={handleAttemptUnlock}
      />
    );
  }

  return (
    <>
      <VaultWorkspace
        identity={identity}
        accountDoc={accountDoc}
        myPrivateKey={privateKey}
        conversations={conversations}
        activating={activating}
        activationError={activationError}
        syncError={syncError}
        needsUnlockCodeForPhone={needsUnlockCodeForPhone}
        onActivatePhone={handleActivatePhone}
        onConversationCreated={(conv) => {
          setConversations((prev) =>
            prev.some((item) => item.id === conv.id) ? prev : [conv, ...prev],
          );
        }}
        onCancelUnlockPrompt={() => {
          setNeedsUnlockCodeForPhone(null);
          setActivationError(null);
        }}
        onOpenSettings={() => setSettingsOpen(true)}
        onLockNow={lockVault}
        onCallActiveChange={setIsCallActive}
        uiSettings={uiSettings}
        contactsVersion={contactsVersion}
        starredRequestTick={starredRequestTick}
      />
      {settingsOpen && (
        <VaultSettingsModal
          identity={identity}
          keyFingerprint={accountDoc?.keyFingerprint ?? null}
          triggerMode={localPrefs.triggerMode}
          autoLockMinutes={localPrefs.autoLockMinutes}
          uiSettings={uiSettings}
          busy={busy}
          onClose={() => setSettingsOpen(false)}
          onLockNow={lockVault}
          onChangeSecretCode={handleChangeSecretCode}
          onUpdatePreferences={handleUpdatePreferences}
          onUpdateUiSettings={handleUpdateUiSettings}
          onUpdateDisplayName={handleUpdateDisplayName}
          onUpdateProfile={handleUpdateProfile}
          onOpenStarred={() => setStarredRequestTick((t) => t + 1)}
          onLocalContactsCleared={() => setContactsVersion((v) => v + 1)}
          onSwitchNumber={handleSwitchNumber}
        />
      )}
    </>
  );
}

export default function App() {
  return (
    <ErrorBoundary>
      <VaultApp />
    </ErrorBoundary>
  );
}
