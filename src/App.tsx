import { useCallback, useEffect, useRef, useState } from 'react';
import { App as CapacitorApp } from '@capacitor/app';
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
  updateDisplayNameEverywhere,
  updatePhoneAccountPrefs,
  updatePhoneAccountSecurity,
  updatePhonePresence,
  updatePhoneProfile,
  upsertDeviceSession,
} from './services/firestoreService';
import {
  detectDeviceLabel,
  getOrCreateDeviceSessionId,
  readAppUiSettings,
  readLocalPrefs,
  writeAppUiSettings,
  writeLocalPrefs,
} from './services/localPrefs';
import {
  loadAccountSnapshotLocal,
  loadConversationsLocal,
  saveAccountSnapshotLocal,
  saveConversationsLocal,
} from './services/localDb';
import { flushOutboxForAccount } from './services/outboxService';
import { clearTempCacheForAccount, ensureAccountDirectories } from './services/mediaStore';
import { configurePushIntegration } from './services/pushNotificationService';
import {
  clearPushBearerToken,
  obtainPushBearerToken,
  setPushSessionContext,
} from './services/pushSessionClient';
import { callTonePlayer } from './utils/ringtone';
import { isCapacitorAndroid, setNativeScreenProtection } from './services/nativeAndroidBridge';
import {
  APP_LIMITS,
  type AppUiSettings,
  type LocalCalculatorPrefs,
  type LocalIdentity,
  type PhoneAccountDoc,
  type ProfilePrivacySettings,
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
  const [conversationsSynced, setConversationsSynced] = useState<boolean>(false);

  const [activating, setActivating] = useState<boolean>(false);
  const [activationError, setActivationError] = useState<string | null>(null);
  const [needsUnlockCodeForPhone, setNeedsUnlockCodeForPhone] = useState<string | null>(null);

  const [settingsOpen, setSettingsOpen] = useState<boolean>(false);
  const [busy, setBusy] = useState<boolean>(false);
  const [syncError, setSyncError] = useState<string | null>(null);
  const [isCallActive, setIsCallActive] = useState<boolean>(false);

  const enteredCodeRef = useRef<string>('');
  const idleTimerRef = useRef<number | null>(null);
  const deviceSessionIdRef = useRef<string>(getOrCreateDeviceSessionId());
  const calcBackHandlerRef = useRef<(() => boolean) | null>(null);
  const workspaceBackHandlerRef = useRef<(() => boolean) | null>(null);
  const settingsBackHandlerRef = useRef<(() => boolean) | null>(null);
  const isUnlockedRef = useRef<boolean>(isUnlocked);
  const settingsOpenRef = useRef<boolean>(settingsOpen);
  const isCallActiveRef = useRef<boolean>(isCallActive);
  const uiSettingsRef = useRef<AppUiSettings>(uiSettings);
  const identityRef = useRef<LocalIdentity | null>(identity);
  const conversationsSyncedRef = useRef<boolean>(false);

  isUnlockedRef.current = isUnlocked;
  settingsOpenRef.current = settingsOpen;
  isCallActiveRef.current = isCallActive;
  uiSettingsRef.current = uiSettings;
  identityRef.current = identity;

  const registerCalcBackHandler = useCallback((handler: (() => boolean) | null) => {
    calcBackHandlerRef.current = handler;
  }, []);
  const registerWorkspaceBackHandler = useCallback((handler: (() => boolean) | null) => {
    workspaceBackHandlerRef.current = handler;
  }, []);
  const registerSettingsBackHandler = useCallback((handler: (() => boolean) | null) => {
    settingsBackHandlerRef.current = handler;
  }, []);

  useEffect(() => {
    callTonePlayer.setEnabled(uiSettings.enableSounds);
  }, [uiSettings.enableSounds]);

  useEffect(() => {
    document.documentElement.dataset.theme = uiSettings.theme;
  }, [uiSettings.theme]);

  useEffect(() => {
    document.documentElement.dir = uiSettings.language === 'en' ? 'ltr' : 'rtl';
    document.documentElement.lang = uiSettings.language;
  }, [uiSettings.language]);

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
    const activeHash = identity?.phoneHash ?? localPrefs.activePhoneHash;
    if (activeHash) {
      // Clears ONLY regenerable temporary cache files; permanent chats/media stay intact
      void clearTempCacheForAccount(activeHash);
    }
    setIsUnlocked(false);
    setSettingsOpen(false);
    setPrivateKey(null);
    setConversations([]);
    conversationsSyncedRef.current = false;
    setConversationsSynced(false);
    setActivationError(null);
    setSyncError(null);
    setIsCallActive(false);
    setNeedsUnlockCodeForPhone(null);
    enteredCodeRef.current = '';
    clearPushBearerToken();
    configurePushIntegration({ getAuthBearerToken: null });
    if (idleTimerRef.current !== null) {
      window.clearTimeout(idleTimerRef.current);
      idleTimerRef.current = null;
    }
  }, [identity?.phoneHash, localPrefs.activePhoneHash]);

  // Bind memory-only Push API ECDH session provider strictly while vault is unlocked with a verified keypair.
  useEffect(() => {
    if (isUnlocked && identity?.phoneHash && privateKey) {
      setPushSessionContext({
        accountId: identity.phoneHash,
        deviceId: deviceSessionIdRef.current,
        privateKey,
      });
      configurePushIntegration({ getAuthBearerToken: obtainPushBearerToken });
    } else {
      clearPushBearerToken();
      configurePushIntegration({ getAuthBearerToken: null });
    }
    return () => {
      clearPushBearerToken();
      configurePushIntegration({ getAuthBearerToken: null });
    };
  }, [isUnlocked, identity?.phoneHash, privateKey]);

  // 1. Immediate local-first conversation hydration right after unlock (no wait for internet or Firestore)
  useEffect(() => {
    if (!isUnlocked || !localPrefs.activePhoneHash) return;
    let cancelled = false;
    const phoneHash = localPrefs.activePhoneHash;
    void ensureAccountDirectories(phoneHash);
    void loadConversationsLocal(phoneHash).then((cached) => {
      if (cancelled || cached.length === 0 || conversationsSyncedRef.current) return;
      setConversations((prev) => (prev.length > 0 ? prev : cached));
    });
    return () => {
      cancelled = true;
    };
  }, [isUnlocked, localPrefs.activePhoneHash]);

  // 2. Keep encrypted account envelope snapshot fresh locally (wrappedPrivateKey stays AES-GCM encrypted)
  useEffect(() => {
    if (!accountDoc?.phoneHash) return;
    void saveAccountSnapshotLocal(accountDoc);
  }, [accountDoc]);

  // 3. Load & verify saved phone identity local-first, decoupled from Firestore sync
  useEffect(() => {
    if (!isUnlocked) return;
    if (!localPrefs.activePhoneHash || !localPrefs.activePhoneNumber) {
      setIdentity(null);
      setAccountDoc(null);
      setPrivateKey(null);
      return;
    }

    const phoneHash = localPrefs.activePhoneHash;
    const phoneNumber = localPrefs.activePhoneNumber;
    const codeCandidate = enteredCodeRef.current;
    if (!codeCandidate) return;

    let cancelled = false;

    const applyVerifiedAccount = async (docData: PhoneAccountDoc): Promise<boolean> => {
      const ok = await verifySecretCode(
        codeCandidate,
        docData.pinHash,
        docData.pinSalt,
        docData.pinIterations,
      );
      if (cancelled) return false;
      if (!ok) {
        setNeedsUnlockCodeForPhone(phoneNumber);
        setAccountDoc(docData);
        setIdentity(null);
        setPrivateKey(null);
        return false;
      }

      const unwrapped = await unwrapPrivateKey(
        docData.wrappedPrivateKey,
        docData.wrapIv,
        docData.wrapSalt,
        codeCandidate,
        docData.pinIterations,
      );
      if (cancelled) return false;

      setAccountDoc(docData);
      setIdentity({
        phoneNumber,
        phoneHash: docData.phoneHash,
        displayName: docData.displayName,
      });
      setPrivateKey(unwrapped);
      setNeedsUnlockCodeForPhone(null);
      setActivationError(null);

      persistPrefs({
        hasCustomCode: true,
        pinHash: docData.pinHash,
        pinSalt: docData.pinSalt,
        pinIterations: docData.pinIterations,
        triggerMode: docData.triggerMode,
        autoLockMinutes: docData.autoLockMinutes,
        activePhoneNumber: phoneNumber,
        activePhoneHash: docData.phoneHash,
        activeDisplayName: docData.displayName,
      });
      return true;
    };

    const runRemoteSync = async (localDoc: PhoneAccountDoc | null) => {
      if (typeof navigator !== 'undefined' && navigator.onLine === false) {
        if (!localDoc && !cancelled) {
          setActivationError(
            'أول تزامن لهذا الحساب يتطلب اتصالاً بالإنترنت لجلب مفاتيح التشفير المغلّفة.',
          );
        }
        return;
      }

      try {
        const remoteDoc = await fetchPhoneAccountByHash(phoneHash);
        if (cancelled) return;
        if (!remoteDoc) {
          setIdentity(null);
          setAccountDoc(null);
          setPrivateKey(null);
          setConversations([]);
          conversationsSyncedRef.current = false;
          setConversationsSynced(false);
          setNeedsUnlockCodeForPhone(null);
          persistPrefs({
            ...readLocalPrefs(),
            activePhoneNumber: undefined,
            activePhoneHash: undefined,
            activeDisplayName: undefined,
          });
          return;
        }

        await saveAccountSnapshotLocal(remoteDoc);
        if (cancelled) return;
        const prevLocal = localDoc;
        cachedSnapshot = remoteDoc;

        // Re-verify & unwrap if no local snapshot existed OR remote security envelope changed
        const envelopeChanged =
          !prevLocal ||
          prevLocal.pinHash !== remoteDoc.pinHash ||
          prevLocal.wrappedPrivateKey !== remoteDoc.wrappedPrivateKey ||
          prevLocal.wrapIv !== remoteDoc.wrapIv ||
          prevLocal.wrapSalt !== remoteDoc.wrapSalt;

        let verified = Boolean(prevLocal);
        if (envelopeChanged) {
          verified = await applyVerifiedAccount(remoteDoc);
        } else {
          setAccountDoc(remoteDoc);
          setIdentity({
            phoneNumber,
            phoneHash: remoteDoc.phoneHash,
            displayName: remoteDoc.displayName,
          });
        }

        if (verified && !cancelled) {
          try {
            await ensureSelfConversation({
              phoneHash: remoteDoc.phoneHash,
              displayName: remoteDoc.displayName,
              publicKeySpki: remoteDoc.publicKeySpki,
              keyFingerprint: remoteDoc.keyFingerprint,
            });
          } catch {
            // Non-blocking: never disrupt local conversations when remote self-thread sync fails
          }
          void flushOutboxForAccount(remoteDoc.phoneHash);
        }
      } catch (err) {
        if (!cancelled && !localDoc) {
          setActivationError(
            err instanceof Error ? err.message : 'تعذر تحميل بيانات الرقم.',
          );
        }
      }
    };

    let cachedSnapshot: PhoneAccountDoc | null = null;
    (async () => {
      try {
        // Step A: Local-first verified unlock using cached encrypted PhoneAccountDoc
        cachedSnapshot = await loadAccountSnapshotLocal(phoneHash);
        if (cancelled) return;
        if (cachedSnapshot) {
          const verified = await applyVerifiedAccount(cachedSnapshot);
          if (!verified || cancelled) return;
        }
      } catch {
        cachedSnapshot = null;
      }

      // Step B: Non-blocking Firestore sync when online (does not block local UI)
      await runRemoteSync(cachedSnapshot);
    })();

    const onOnline = () => {
      if (!cancelled) {
        void runRemoteSync(cachedSnapshot);
      }
    };
    window.addEventListener('online', onOnline);

    return () => {
      cancelled = true;
      window.removeEventListener('online', onOnline);
    };
  }, [isUnlocked, localPrefs.activePhoneHash, localPrefs.activePhoneNumber, persistPrefs]);

  // Presence heartbeat & device session registration (throttled for free-tier quota)
  useEffect(() => {
    if (!isUnlocked || !identity?.phoneHash) return;
    const phoneHash = identity.phoneHash;
    const sessionId = deviceSessionIdRef.current;
    void upsertDeviceSession(phoneHash, sessionId, detectDeviceLabel());
    void updatePhonePresence(phoneHash, document.visibilityState === 'visible');

    const interval = window.setInterval(() => {
      if (document.visibilityState === 'visible') {
        void updatePhonePresence(phoneHash, true);
      }
    }, 90000);

    const onVis = () => {
      void updatePhonePresence(phoneHash, document.visibilityState === 'visible');
    };
    const onPageHide = () => {
      void updatePhonePresence(phoneHash, false);
    };
    document.addEventListener('visibilitychange', onVis);
    window.addEventListener('pagehide', onPageHide);
    return () => {
      window.clearInterval(interval);
      document.removeEventListener('visibilitychange', onVis);
      window.removeEventListener('pagehide', onPageHide);
      void updatePhonePresence(phoneHash, false);
    };
  }, [isUnlocked, identity?.phoneHash]);

  // Live conversation subscription when unlocked and phone activated
  useEffect(() => {
    if (!isUnlocked || !identity || !privateKey) return;
    setSyncError(null);
    const unsub = subscribeConversations(
      identity.phoneHash,
      (items) => {
        setSyncError(null);
        conversationsSyncedRef.current = true;
        setConversationsSynced(true);
        setConversations(items);
        void saveConversationsLocal(identity.phoneHash, items);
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

  // Android native lifecycle: FLAG_SECURE, step-by-step back button, and clean background/resume handling.
  useEffect(() => {
    if (!isCapacitorAndroid()) return undefined;
    void setNativeScreenProtection(true);

    let disposed = false;
    let removeBack: (() => Promise<void>) | null = null;
    let removeState: (() => Promise<void>) | null = null;

    void CapacitorApp.addListener('backButton', () => {
      if (!isUnlockedRef.current) {
        const handled = calcBackHandlerRef.current?.() ?? false;
        if (!handled) void CapacitorApp.minimizeApp();
        return;
      }
      if (isCallActiveRef.current) {
        return;
      }
      if (settingsOpenRef.current) {
        const handled = settingsBackHandlerRef.current?.() ?? false;
        if (!handled) setSettingsOpen(false);
        return;
      }
      const handled = workspaceBackHandlerRef.current?.() ?? false;
      if (!handled) {
        void CapacitorApp.minimizeApp();
      }
    })
      .then((handle) => {
        if (disposed) void handle.remove().catch(() => {});
        else removeBack = () => handle.remove();
      })
      .catch(() => {});

    void CapacitorApp.addListener('appStateChange', ({ isActive }) => {
      const currentHash = identityRef.current?.phoneHash;
      if (!isActive) {
        if (isUnlockedRef.current && currentHash) {
          void updatePhonePresence(currentHash, false);
        }
        if (isUnlockedRef.current && uiSettingsRef.current.lockOnHide && !isCallActiveRef.current) {
          lockVault();
        }
        return;
      }
      void setNativeScreenProtection(true);
      if (isUnlockedRef.current && currentHash) {
        void updatePhonePresence(currentHash, true);
        void flushOutboxForAccount(currentHash);
      }
    })
      .then((handle) => {
        if (disposed) void handle.remove().catch(() => {});
        else removeState = () => handle.remove();
      })
      .catch(() => {});

    return () => {
      disposed = true;
      if (removeBack) void removeBack().catch(() => {});
      if (removeState) void removeState().catch(() => {});
    };
  }, [lockVault]);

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

  const handleUpdateDisplayName = useCallback(
    async (newName: string) => {
      if (!identity) return;
      setBusy(true);
      try {
        const clean = await updateDisplayNameEverywhere({
          phoneHash: identity.phoneHash,
          displayName: newName,
          conversations,
        });
        setIdentity({ ...identity, displayName: clean });
        if (accountDoc) setAccountDoc({ ...accountDoc, displayName: clean });
        persistPrefs({ ...localPrefs, activeDisplayName: clean });
      } finally {
        setBusy(false);
      }
    },
    [accountDoc, conversations, identity, localPrefs, persistPrefs],
  );

  const handleUpdateProfileDetails = useCallback(
    async (updates: {
      bio?: string;
      avatarDataUrl?: string;
      privacySettings?: ProfilePrivacySettings;
    }) => {
      if (!identity || !accountDoc) return;
      setBusy(true);
      try {
        await updatePhoneProfile(identity.phoneHash, updates);
        setAccountDoc({
          ...accountDoc,
          ...(typeof updates.bio === 'string' ? { bio: updates.bio } : {}),
          ...(typeof updates.avatarDataUrl === 'string'
            ? { avatarDataUrl: updates.avatarDataUrl }
            : {}),
          ...(updates.privacySettings ? { privacySettings: updates.privacySettings } : {}),
        });
      } finally {
        setBusy(false);
      }
    },
    [accountDoc, identity],
  );

  const handleSwitchNumber = useCallback(() => {
    const prevHash = identity?.phoneHash ?? localPrefs.activePhoneHash;
    if (prevHash) {
      // Safe cleanup of ONLY temporary preview cache when switching accounts
      void clearTempCacheForAccount(prevHash);
    }
    setSettingsOpen(false);
    setIdentity(null);
    setAccountDoc(null);
    setPrivateKey(null);
    setConversations([]);
    conversationsSyncedRef.current = false;
    setConversationsSynced(false);
    setSyncError(null);
    setNeedsUnlockCodeForPhone(null);
    setActivationError(null);
    clearPushBearerToken();
    configurePushIntegration({ getAuthBearerToken: null });
    persistPrefs({
      ...localPrefs,
      activePhoneNumber: undefined,
      activePhoneHash: undefined,
      activeDisplayName: undefined,
    });
  }, [identity?.phoneHash, localPrefs, persistPrefs]);

  if (!isUnlocked) {
    return (
      <CalculatorView
        triggerMode={localPrefs.triggerMode}
        onAttemptUnlock={handleAttemptUnlock}
        onRegisterBackHandler={registerCalcBackHandler}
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
        conversationsSynced={conversationsSynced}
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
        onRegisterBackHandler={registerWorkspaceBackHandler}
      />
      {settingsOpen && (
        <VaultSettingsModal
          identity={identity}
          keyFingerprint={accountDoc?.keyFingerprint ?? null}
          bio={accountDoc?.bio ?? ''}
          avatarDataUrl={accountDoc?.avatarDataUrl ?? ''}
          privacySettings={
            accountDoc?.privacySettings ?? {
              lastSeen: 'everyone',
              avatar: 'everyone',
              bio: 'everyone',
            }
          }
          currentSessionId={deviceSessionIdRef.current}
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
          onUpdateProfileDetails={handleUpdateProfileDetails}
          onLocalContactsCleared={() => setContactsVersion((v) => v + 1)}
          onSwitchNumber={handleSwitchNumber}
          onRegisterBackHandler={registerSettingsBackHandler}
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
