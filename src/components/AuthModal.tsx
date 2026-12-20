import React, { useEffect, useState } from 'react';
import { Code2, Download, ExternalLink, ShieldCheck, UserCheck, X } from 'lucide-react';
import { firebaseProjectId, signInAsGuest, signInWithGoogle, WorkspaceMode } from '../firebase';

interface AuthModalProps {
  isOpen: boolean;
  initialMode?: WorkspaceMode;
  onClose: () => void;
  onSignedIn?: (mode: WorkspaceMode) => void;
  onGuestBrowseFallback: (name: string) => void;
}

export const AuthModal: React.FC<AuthModalProps> = ({
  isOpen,
  initialMode = 'visitor',
  onClose,
  onSignedIn,
  onGuestBrowseFallback,
}) => {
  const [accountMode, setAccountMode] = useState<WorkspaceMode>(initialMode);
  const [guestName, setGuestName] = useState('');
  const [loadingMode, setLoadingMode] = useState<'google' | 'guest' | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [showConsoleHelp, setShowConsoleHelp] = useState(false);

  useEffect(() => {
    if (isOpen) {
      setAccountMode(initialMode);
      setErrorMsg(null);
      setShowConsoleHelp(false);
    }
  }, [isOpen, initialMode]);

  if (!isOpen) return null;

  const isDev = accountMode === 'developer';

  const handleGoogleSignIn = async () => {
    setErrorMsg(null);
    setShowConsoleHelp(false);
    setLoadingMode('google');
    try {
      await signInWithGoogle(accountMode);
      onSignedIn?.(accountMode);
      onClose();
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Google Sign-In failed.';
      setErrorMsg(msg);
    } finally {
      setLoadingMode(null);
    }
  };

  const handleGuestSignIn = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    setShowConsoleHelp(false);
    setLoadingMode('guest');
    try {
      const result = await signInAsGuest(guestName.trim() || undefined, accountMode);
      if (result.status === 'signed_in') {
        onSignedIn?.(accountMode);
        onClose();
      } else {
        setShowConsoleHelp(true);
        setErrorMsg(result.message);
      }
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Guest sign-in failed.';
      setErrorMsg(msg);
    } finally {
      setLoadingMode(null);
    }
  };

  const consoleAuthUrl = `https://console.firebase.google.com/project/${firebaseProjectId}/authentication/providers`;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 backdrop-blur-xs p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="auth-modal-title"
    >
      <div className="w-full max-w-md bg-white border border-slate-200 rounded-xl shadow-lg overflow-hidden">
        <div className="flex items-center justify-between px-6 py-4 border-b border-slate-200">
          <h2 id="auth-modal-title" className="text-lg font-semibold text-slate-900">
            {isDev ? 'Developer Sign In — OpenPlay Studio' : 'Sign in to OpenPlay'}
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close sign in dialog"
            className="p-2 text-slate-500 hover:text-slate-900 rounded-lg hover:bg-slate-100 transition-colors"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-6 space-y-5">
          {/* Account Mode Selector */}
          <div className="space-y-2">
            <p className="text-xs font-medium text-slate-700">Choose your real-time workspace</p>
            <div className="grid grid-cols-2 gap-2 p-1 bg-slate-100 rounded-lg">
              <button
                type="button"
                onClick={() => setAccountMode('visitor')}
                className={`flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-semibold rounded-md transition-colors whitespace-nowrap ${
                  !isDev
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <Download className="w-3.5 h-3.5 text-emerald-700" />
                Visitor / Install Apps
              </button>
              <button
                type="button"
                onClick={() => setAccountMode('developer')}
                className={`flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-semibold rounded-md transition-colors whitespace-nowrap ${
                  isDev
                    ? 'bg-slate-900 text-white shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <Code2 className="w-3.5 h-3.5" />
                Developer Console
              </button>
            </div>
            <p className="text-xs text-slate-600 leading-relaxed">
              {isDev
                ? 'Opens the dedicated Developer Console: publish APKs, push live updates, inspect downloads, and reply to user reviews.'
                : 'Opens the OpenPlay Storefront: install & auto-update APKs, sync your library across devices, and post reviews.'}
            </p>
          </div>

          <button
            type="button"
            disabled={loadingMode !== null}
            onClick={handleGoogleSignIn}
            className={`w-full flex items-center justify-center gap-3 px-4 py-2.5 text-sm font-semibold text-white disabled:opacity-60 rounded-lg transition-colors whitespace-nowrap ${
              isDev ? 'bg-slate-900 hover:bg-slate-800' : 'bg-emerald-700 hover:bg-emerald-800'
            }`}
          >
            <svg className="w-4 h-4 shrink-0" viewBox="0 0 24 24" aria-hidden="true">
              <path
                fill="currentColor"
                d="M21.35 11.1h-9.17v2.73h6.51c-.33 3.81-3.5 5.44-6.5 5.44C8.36 19.27 5 16.25 5 12c0-4.1 3.2-7.27 7.2-7.27c3.09 0 4.9 1.97 4.9 1.97L19 4.72S16.56 2 12.1 2C6.42 2 2.03 6.8 2.03 12c0 5.05 4.13 10 10.22 10c5.35 0 9.25-3.67 9.25-9.09c0-1.15-.15-1.81-.15-1.81Z"
              />
            </svg>
            {loadingMode === 'google'
              ? 'Connecting Google...'
              : isDev
                ? 'Continue as Developer with Google'
                : 'Continue with Google'}
          </button>

          <div className="relative flex items-center">
            <div className="flex-grow border-t border-slate-200" />
            <span className="px-3 text-xs font-medium text-slate-400">or</span>
            <div className="flex-grow border-t border-slate-200" />
          </div>

          <form onSubmit={handleGuestSignIn} className="space-y-3">
            <div>
              <label htmlFor="guest-name" className="block text-xs font-medium text-slate-700 mb-1.5">
                {isDev ? 'Developer / Studio Name (Guest)' : 'Guest Display Name (optional)'}
              </label>
              <input
                id="guest-name"
                type="text"
                maxLength={80}
                value={guestName}
                onChange={(e) => setGuestName(e.target.value)}
                placeholder={isDev ? 'e.g. PixelForge Studio' : 'e.g. Alex Visitor'}
                className="w-full px-3.5 py-2 text-sm bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-700 focus:bg-white transition-colors"
              />
            </div>
            <button
              type="submit"
              disabled={loadingMode !== null}
              className="w-full flex items-center justify-center gap-2 px-4 py-2.5 text-sm font-medium text-slate-800 bg-slate-100 hover:bg-slate-200 disabled:opacity-60 rounded-lg transition-colors whitespace-nowrap"
            >
              <UserCheck className="w-4 h-4 text-slate-600" />
              {loadingMode === 'guest'
                ? 'Starting Guest Session...'
                : isDev
                  ? 'Enter Developer Console as Guest'
                  : 'Continue as Guest'}
            </button>
          </form>

          {errorMsg && (
            <div className="p-3.5 bg-amber-50 border border-amber-200 rounded-lg text-xs text-amber-900 space-y-2">
              <p>{errorMsg}</p>
              {showConsoleHelp && (
                <div className="space-y-2 pt-1">
                  <p className="text-amber-800">
                    To allow Guest accounts to publish & review in Firebase: open Authentication &rarr; Sign-in method &rarr; enable <strong>Anonymous</strong>.
                  </p>
                  <div className="flex flex-wrap items-center gap-3">
                    <a
                      href={consoleAuthUrl}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center gap-1 font-semibold text-emerald-800 hover:underline"
                    >
                      Open Firebase Auth Settings
                      <ExternalLink className="w-3.5 h-3.5" />
                    </a>
                    <button
                      type="button"
                      onClick={() => {
                        onGuestBrowseFallback(guestName.trim() || 'Guest Visitor');
                        onClose();
                      }}
                      className="font-semibold text-slate-900 underline"
                    >
                      Browse Store as Visitor Now
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}

          <div className="flex items-center gap-2 text-xs text-slate-500 pt-1">
            <ShieldCheck className="w-4 h-4 text-emerald-700 shrink-0" />
            <span>Protected by Firebase Authentication and strict Firestore security rules.</span>
          </div>
        </div>
      </div>
    </div>
  );
};
