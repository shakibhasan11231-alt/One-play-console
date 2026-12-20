import { useEffect, useMemo, useState } from 'react';
import { onAuthStateChanged, User } from 'firebase/auth';
import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  increment,
  limit,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
} from 'firebase/firestore';
import {
  ArrowLeft,
  Check,
  Clock,
  Code2,
  Download,
  LogOut,
  Package,
  RefreshCw,
  Search,
  Star,
  User as UserIcon,
  X,
} from 'lucide-react';
import { AppDetailView } from './components/AppDetailView';
import { AppIcon } from './components/AppIcon';
import { AuthModal } from './components/AuthModal';
import { ConsoleTab, DeveloperConsoleView } from './components/DeveloperConsoleView';
import { ErrorBoundary } from './components/ErrorBoundary';
import { LibraryAndStudioView } from './components/LibraryAndStudioView';
import {
  auth,
  db,
  ensureUserDocument,
  handleFirestoreError,
  logoutUser,
  OperationType,
  updateUserWorkspaceMode,
  WorkspaceMode,
} from './firebase';
import {
  APP_CATEGORIES,
  AppListing,
  formatBytes,
  formatDownloads,
  getAppInstallState,
  UserLibraryEntry,
} from './types/store';
import { AppCategory } from './utils/apkParser';

type StoreView =
  | 'apps'
  | 'games'
  | 'kids'
  | 'charts'
  | 'library'
  | 'detail'
  | 'developer';
type SortMode = 'newest' | 'downloads' | 'rating';
type ChartTab = 'top_free' | 'top_rated' | 'trending';

const RECENT_SEARCH_KEY = 'openplay_recent_searches';
const INSTALLED_VERSIONS_KEY = 'openplay_installed_versions';

function StorefrontApp() {
  const [authReady, setAuthReady] = useState(false);
  const [user, setUser] = useState<User | null>(null);
  const [workspaceMode, setWorkspaceMode] = useState<WorkspaceMode>('visitor');
  const [studioDisplayName, setStudioDisplayName] = useState<string | undefined>(undefined);
  const [developerPortalGate, setDeveloperPortalGate] = useState(false);
  const [previewStorefront, setPreviewStorefront] = useState(false);
  const [consoleInitialTab, setConsoleInitialTab] = useState<ConsoleTab>('overview');
  const [guestVisitorName, setGuestVisitorName] = useState<string | null>(null);
  const [authModalOpen, setAuthModalOpen] = useState(false);
  const [authInitialMode, setAuthInitialMode] = useState<WorkspaceMode>('visitor');

  const [view, setView] = useState<StoreView>('apps');
  const [selectedAppId, setSelectedAppId] = useState<string | null>(null);
  const [selectedDev, setSelectedDev] = useState<{ id: string; name: string } | null>(null);

  const [apps, setApps] = useState<AppListing[]>([]);
  const [appsLoading, setAppsLoading] = useState(true);
  const [myPublishedApps, setMyPublishedApps] = useState<AppListing[]>([]);
  const [libraryMap, setLibraryMap] = useState<Record<string, UserLibraryEntry>>({});
  const [localInstalledVersions, setLocalInstalledVersions] = useState<Record<string, number>>(() => {
    try {
      const raw = localStorage.getItem(INSTALLED_VERSIONS_KEY);
      return raw ? (JSON.parse(raw) as Record<string, number>) : {};
    } catch {
      return {};
    }
  });

  const [searchQuery, setSearchQuery] = useState('');
  const [searchFocused, setSearchFocused] = useState(false);
  const [recentSearches, setRecentSearches] = useState<string[]>(() => {
    try {
      const raw = localStorage.getItem(RECENT_SEARCH_KEY);
      return raw ? (JSON.parse(raw) as string[]) : [];
    } catch {
      return [];
    }
  });
  const [selectedCategory, setSelectedCategory] = useState<'All' | AppCategory>('All');
  const [sortMode, setSortMode] = useState<SortMode>('newest');
  const [chartTab, setChartTab] = useState<ChartTab>('top_free');
  const [chartCategory, setChartCategory] = useState<'All' | AppCategory>('All');
  const [toastMsg, setToastMsg] = useState<string | null>(null);

  const showToast = (msg: string) => {
    setToastMsg(msg);
    setTimeout(() => {
      setToastMsg((prev) => (prev === msg ? null : prev));
    }, 3200);
  };

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const deepApp = params.get('app');
    const deepDev = params.get('dev');
    const portal = params.get('portal');
    if (portal === 'developer') {
      setDeveloperPortalGate(true);
    } else if (deepApp) {
      setSelectedAppId(deepApp);
      setView('detail');
    } else if (deepDev) {
      setSelectedDev({ id: deepDev, name: params.get('name') || 'Developer' });
      setView('developer');
    }
  }, []);

  useEffect(() => {
    const unsub = onAuthStateChanged(auth, (firebaseUser) => {
      setUser(firebaseUser);
      setAuthReady(true);
    });
    return unsub;
  }, []);

  // Real-time published catalog listener
  useEffect(() => {
    if (!authReady) return;
    const appsPath = 'apps';
    const q = query(
      collection(db, 'apps'),
      where('status', '==', 'published'),
      limit(60)
    );
    const unsub = onSnapshot(
      q,
      (snap) => {
        const list = snap.docs.map((d) => ({
          ...(d.data() as Omit<AppListing, 'id'>),
          id: d.id,
        }));
        setApps(list);
        setAppsLoading(false);
      },
      (err) => {
        setAppsLoading(false);
        handleFirestoreError(err, OperationType.LIST, appsPath);
      }
    );
    return unsub;
  }, [authReady]);

  // Real-time publisher, user role (workspaceMode), & library listeners
  useEffect(() => {
    if (!authReady || !user) {
      setMyPublishedApps([]);
      setLibraryMap({});
      setWorkspaceMode('visitor');
      setStudioDisplayName(undefined);
      setPreviewStorefront(false);
      return;
    }

    const userPath = `users/${user.uid}`;
    const unsubProfile = onSnapshot(
      doc(db, 'users', user.uid),
      (snap) => {
        if (!snap.exists()) {
          void ensureUserDocument(user);
          return;
        }
        const data = snap.data() as {
          workspaceMode?: WorkspaceMode;
          displayName?: string;
        };
        const nextMode: WorkspaceMode =
          data.workspaceMode === 'developer' ? 'developer' : 'visitor';
        setWorkspaceMode(nextMode);
        setStudioDisplayName(data.displayName);
      },
      (err) => {
        handleFirestoreError(err, OperationType.GET, userPath);
      }
    );

    const myAppsQuery = query(
      collection(db, 'apps'),
      where('publisherId', '==', user.uid),
      limit(50)
    );
    const unsubMyApps = onSnapshot(
      myAppsQuery,
      (snap) => {
        const list = snap.docs
          .map((d) => ({
            ...(d.data() as Omit<AppListing, 'id'>),
            id: d.id,
          }))
          .sort((a, b) => (b.updatedAt?.toMillis?.() ?? 0) - (a.updatedAt?.toMillis?.() ?? 0));
        setMyPublishedApps(list);
      },
      (err) => {
        handleFirestoreError(err, OperationType.LIST, 'apps');
      }
    );

    const libraryPath = `users/${user.uid}/library`;
    const libQuery = query(
      collection(db, 'users', user.uid, 'library'),
      where('userId', '==', user.uid),
      limit(100)
    );
    const unsubLib = onSnapshot(
      libQuery,
      (snap) => {
        const next: Record<string, UserLibraryEntry> = {};
        for (const docSnap of snap.docs) {
          next[docSnap.id] = docSnap.data() as UserLibraryEntry;
        }
        setLibraryMap(next);
      },
      (err) => {
        handleFirestoreError(err, OperationType.LIST, libraryPath);
      }
    );

    return () => {
      unsubProfile();
      unsubMyApps();
      unsubLib();
    };
  }, [authReady, user]);

  const filteredApps = useMemo(() => {
    const term = searchQuery.trim().toLowerCase();
    const list = apps.filter((app) => {
      if (view === 'games' && app.category !== 'Games') return false;
      if (view === 'kids' && app.contentRating !== 'Everyone') return false;
      if (view === 'apps' && selectedCategory !== 'All' && app.category !== selectedCategory) {
        return false;
      }
      if (!term) return true;
      return (
        app.name.toLowerCase().includes(term) ||
        app.packageName.toLowerCase().includes(term) ||
        app.publisherName.toLowerCase().includes(term) ||
        app.category.toLowerCase().includes(term)
      );
    });

    return [...list].sort((a, b) => {
      if (sortMode === 'downloads') return b.downloads - a.downloads;
      if (sortMode === 'rating') {
        const avgA = a.ratingCount > 0 ? a.ratingSum / a.ratingCount : 0;
        const avgB = b.ratingCount > 0 ? b.ratingSum / b.ratingCount : 0;
        return avgB - avgA || b.ratingCount - a.ratingCount;
      }
      return (b.createdAt?.toMillis?.() ?? 0) - (a.createdAt?.toMillis?.() ?? 0);
    });
  }, [apps, view, searchQuery, selectedCategory, sortMode]);

  const searchSuggestions = useMemo(() => {
    const term = searchQuery.trim().toLowerCase();
    if (!term) return [];
    return apps
      .filter(
        (a) =>
          a.name.toLowerCase().includes(term) ||
          a.packageName.toLowerCase().includes(term) ||
          a.publisherName.toLowerCase().includes(term)
      )
      .slice(0, 6);
  }, [apps, searchQuery]);

  const topChartApps = useMemo(() => {
    const scoped =
      chartCategory === 'All'
        ? apps
        : apps.filter((a) => a.category === chartCategory);

    return [...scoped].sort((a, b) => {
      if (chartTab === 'top_rated') {
        const avgA = a.ratingCount > 0 ? a.ratingSum / a.ratingCount : 0;
        const avgB = b.ratingCount > 0 ? b.ratingSum / b.ratingCount : 0;
        return avgB - avgA || b.ratingCount - a.ratingCount;
      }
      if (chartTab === 'trending') {
        return (b.updatedAt?.toMillis?.() ?? 0) - (a.updatedAt?.toMillis?.() ?? 0);
      }
      if (b.downloads !== a.downloads) return b.downloads - a.downloads;
      const avgA = a.ratingCount > 0 ? a.ratingSum / a.ratingCount : 0;
      const avgB = b.ratingCount > 0 ? b.ratingSum / b.ratingCount : 0;
      return avgB - avgA;
    });
  }, [apps, chartCategory, chartTab]);

  const developerApps = useMemo(() => {
    if (!selectedDev) return [];
    return apps.filter((a) => a.publisherId === selectedDev.id);
  }, [apps, selectedDev]);

  const totalInstalls = useMemo(
    () => apps.reduce((sum, a) => sum + (a.downloads || 0), 0),
    [apps]
  );

  const uniquePublishersCount = useMemo(() => {
    return new Set(apps.map((a) => a.publisherId)).size;
  }, [apps]);

  const selectedApp = useMemo(() => {
    if (!selectedAppId) return null;
    return (
      apps.find((a) => a.id === selectedAppId) ||
      myPublishedApps.find((a) => a.id === selectedAppId) ||
      null
    );
  }, [apps, myPublishedApps, selectedAppId]);

  const updatesCount = useMemo(() => {
    return apps.filter((app) => {
      const { state } = getAppInstallState(app, libraryMap[app.id], localInstalledVersions[app.id]);
      return state === 'update_available';
    }).length;
  }, [apps, libraryMap, localInstalledVersions]);

  const updateUrlParams = (params: Record<string, string | null>) => {
    const url = new URL(window.location.href);
    url.search = '';
    for (const [k, v] of Object.entries(params)) {
      if (v) url.searchParams.set(k, v);
    }
    window.history.replaceState({}, '', url.toString());
  };

  const navigateStoreView = (nextView: StoreView) => {
    setDeveloperPortalGate(false);
    setView(nextView);
    if (nextView !== 'detail') setSelectedAppId(null);
    if (nextView !== 'developer') setSelectedDev(null);
    updateUrlParams({});
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const openAppDetail = (appId: string) => {
    setSelectedAppId(appId);
    setView('detail');
    setSearchFocused(false);
    updateUrlParams({ app: appId });
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const openDeveloperPage = (publisherId: string, publisherName: string) => {
    setSelectedDev({ id: publisherId, name: publisherName });
    setView('developer');
    updateUrlParams({ dev: publisherId, name: publisherName });
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const recordSearchTerm = (term: string) => {
    const clean = term.trim();
    if (!clean) return;
    const next = [clean, ...recentSearches.filter((t) => t !== clean)].slice(0, 5);
    setRecentSearches(next);
    try {
      localStorage.setItem(RECENT_SEARCH_KEY, JSON.stringify(next));
    } catch {
      // ignore storage errors
    }
  };

  const handleInstallApp = async (app: AppListing) => {
    const { state } = getAppInstallState(app, libraryMap[app.id], localInstalledVersions[app.id]);
    const isUpdating = state === 'update_available';

    const downloadUrl = `/api/apks/${encodeURIComponent(app.apkFileId)}/download?filename=${encodeURIComponent(app.apkFileName)}`;
    const link = document.createElement('a');
    link.href = downloadUrl;
    link.download = app.apkFileName;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);

    setLocalInstalledVersions((prev) => {
      const next = { ...prev, [app.id]: app.versionCode };
      try {
        localStorage.setItem(INSTALLED_VERSIONS_KEY, JSON.stringify(next));
      } catch {
        // ignore storage errors
      }
      return next;
    });

    showToast(
      isUpdating
        ? `Updating ${app.name} to v${app.versionName} (${formatBytes(app.sizeBytes)})`
        : `Downloading ${app.name} (${formatBytes(app.sizeBytes)})`
    );

    if (user) {
      const appPath = `apps/${app.id}`;
      try {
        await updateDoc(doc(db, 'apps', app.id), {
          downloads: increment(1),
          updatedAt: serverTimestamp(),
        });
      } catch (err) {
        handleFirestoreError(err, OperationType.UPDATE, appPath);
      }

      const libRef = doc(db, 'users', user.uid, 'library', app.id);
      const libPath = `users/${user.uid}/library/${app.id}`;
      try {
        const existingLib = await getDoc(libRef);
        if (existingLib.exists()) {
          await updateDoc(libRef, {
            installed: true,
            installedVersionCode: app.versionCode,
            updatedAt: serverTimestamp(),
          });
        } else {
          await setDoc(libRef, {
            appId: app.id,
            userId: user.uid,
            wishlisted: false,
            installed: true,
            installedVersionCode: app.versionCode,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
        }
      } catch (err) {
        handleFirestoreError(err, OperationType.WRITE, libPath);
      }
    }
  };

  const handleToggleWishlist = async (app: AppListing) => {
    if (!user) {
      setAuthModalOpen(true);
      return;
    }
    const libRef = doc(db, 'users', user.uid, 'library', app.id);
    const libPath = `users/${user.uid}/library/${app.id}`;
    const current = libraryMap[app.id];
    const nextWishlisted = !(current?.wishlisted ?? false);
    try {
      const existingLib = await getDoc(libRef);
      if (existingLib.exists()) {
        await updateDoc(libRef, {
          wishlisted: nextWishlisted,
          updatedAt: serverTimestamp(),
        });
      } else {
        await setDoc(libRef, {
          appId: app.id,
          userId: user.uid,
          wishlisted: nextWishlisted,
          installed: false,
          installedVersionCode: 0,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }
      showToast(nextWishlisted ? `Saved ${app.name} to wishlist` : `Removed ${app.name} from wishlist`);
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, libPath);
    }
  };

  const handleRemoveFromLibrary = async (app: AppListing) => {
    setLocalInstalledVersions((prev) => {
      if (!(app.id in prev)) return prev;
      const next = { ...prev };
      delete next[app.id];
      try {
        localStorage.setItem(INSTALLED_VERSIONS_KEY, JSON.stringify(next));
      } catch {
        // ignore storage errors
      }
      return next;
    });

    if (!user) {
      showToast(`Removed ${app.name} from installed apps`);
      return;
    }

    const libPath = `users/${user.uid}/library/${app.id}`;
    try {
      await deleteDoc(doc(db, 'users', user.uid, 'library', app.id));
      showToast(`Removed ${app.name} from your library`);
    } catch (err) {
      handleFirestoreError(err, OperationType.DELETE, libPath);
    }
  };

  const handleShareApp = async (app: AppListing) => {
    const url = `${window.location.origin}/?app=${encodeURIComponent(app.id)}`;
    if (navigator.share) {
      try {
        await navigator.share({
          title: `${app.name} on OpenPlay`,
          text: app.summary,
          url,
        });
        return;
      } catch {
        // Fallback to clipboard
      }
    }
    await navigator.clipboard.writeText(url).catch(() => {});
    showToast('App store link copied to clipboard');
  };

  const activeAccountLabel = user
    ? studioDisplayName || user.displayName || (user.isAnonymous ? 'Guest' : 'Account')
    : guestVisitorName;

  const openAuthModal = (mode: WorkspaceMode = 'visitor') => {
    setAuthInitialMode(mode);
    setAuthModalOpen(true);
  };

  const handleOpenDeveloperPortal = async (targetTab: ConsoleTab = 'overview') => {
    if (!user) {
      setDeveloperPortalGate(true);
      updateUrlParams({ portal: 'developer' });
      window.scrollTo({ top: 0, behavior: 'smooth' });
      return;
    }
    setDeveloperPortalGate(false);
    setConsoleInitialTab(targetTab);
    setPreviewStorefront(false);
    if (workspaceMode !== 'developer') {
      await updateUserWorkspaceMode(user.uid, 'developer');
      showToast('Switched to OpenPlay Developer Console');
    }
  };

  const handleSwitchToVisitorMode = async () => {
    if (!user) return;
    setPreviewStorefront(false);
    setDeveloperPortalGate(false);
    updateUrlParams({});
    await updateUserWorkspaceMode(user.uid, 'visitor');
    showToast('Switched to Visitor Storefront mode');
  };

  const showDeveloperConsole = Boolean(
    user && workspaceMode === 'developer' && !previewStorefront
  );

  if (showDeveloperConsole && user) {
    return (
      <>
        <DeveloperConsoleView
          user={user}
          studioDisplayName={studioDisplayName}
          myPublishedApps={myPublishedApps}
          initialTab={consoleInitialTab}
          onOpenStoreApp={(appId) => {
            setPreviewStorefront(true);
            openAppDetail(appId);
          }}
          onPreviewStorefront={() => {
            setPreviewStorefront(true);
            navigateStoreView('apps');
          }}
          onSwitchToVisitorRole={handleSwitchToVisitorMode}
          onSignOut={logoutUser}
          onToast={showToast}
        />
        {toastMsg && (
          <div
            role="status"
            className="fixed bottom-5 right-5 z-50 px-4 py-2.5 bg-slate-900 text-white text-xs font-medium rounded-lg shadow-lg"
          >
            {toastMsg}
          </div>
        )}
      </>
    );
  }

  if (developerPortalGate && !user) {
    return (
      <div className="min-h-screen flex flex-col bg-slate-50 text-slate-900">
        <header className="sticky top-0 z-40 bg-slate-900 text-white border-b border-slate-800">
          <div className="max-w-7xl mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-8">
            <button
              type="button"
              onClick={() => navigateStoreView('apps')}
              className="text-lg font-extrabold tracking-tight text-white whitespace-nowrap shrink-0 cursor-pointer"
            >
              OpenPlay Console
            </button>

            <nav className="hidden md:flex items-center gap-6 text-sm font-medium text-slate-300">
              <button
                type="button"
                onClick={() => navigateStoreView('apps')}
                className="hover:text-white transition-colors whitespace-nowrap shrink-0"
              >
                Visitor Storefront
              </button>
              <button
                type="button"
                onClick={() => navigateStoreView('charts')}
                className="hover:text-white transition-colors whitespace-nowrap shrink-0"
              >
                Top Charts
              </button>
            </nav>

            <button
              type="button"
              onClick={() => openAuthModal('developer')}
              className="px-4 py-2 text-xs font-semibold text-white bg-emerald-700 hover:bg-emerald-600 rounded-lg transition-colors whitespace-nowrap shrink-0"
            >
              Developer Sign In
            </button>
          </div>
        </header>

        <main className="flex-1 max-w-6xl w-full mx-auto px-4 sm:px-6 py-10 space-y-10">
          <section className="grid grid-cols-1 lg:grid-cols-12 bg-white border border-slate-200 rounded-xl overflow-hidden items-stretch">
            <div className="lg:col-span-6 p-8 sm:p-10 flex flex-col justify-center space-y-5">
              <p className="text-xs font-semibold text-emerald-800 tracking-wide">
                OpenPlay Developer Portal
              </p>
              <h1 className="text-3xl sm:text-4xl font-extrabold text-slate-900 tracking-tight leading-tight">
                Publish Android APKs and push real-time updates directly to users.
              </h1>
              <p className="text-sm sm:text-base text-slate-600 leading-relaxed max-w-xl">
                Separate developer workspace built for Android publishers: automatic manifest parsing, SHA-256 package verification, full version history tracking, and live user review replies.
              </p>
              <div className="flex flex-wrap items-center gap-3 pt-1">
                <button
                  type="button"
                  onClick={() => openAuthModal('developer')}
                  className="inline-flex items-center gap-2 px-5 py-2.5 text-sm font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded-lg transition-colors whitespace-nowrap"
                >
                  <Code2 className="w-4 h-4" />
                  Sign in to Developer Console
                </button>
                <button
                  type="button"
                  onClick={() => navigateStoreView('apps')}
                  className="inline-flex items-center gap-2 px-5 py-2.5 text-sm font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg transition-colors whitespace-nowrap"
                >
                  <ArrowLeft className="w-4 h-4" />
                  Back to Visitor Store
                </button>
              </div>
            </div>

            <div className="lg:col-span-6 relative min-h-[260px]">
              <img
                src="/src/assets/images/publisher_studio_banner_1797774748688.jpg"
                alt="OpenPlay Android developer publishing studio"
                referrerPolicy="no-referrer"
                className="w-full h-full object-cover"
              />
            </div>
          </section>

          <section className="grid grid-cols-1 md:grid-cols-3 gap-6">
            <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-2">
              <h2 className="text-base font-bold text-slate-900">01. One-Step APK Extraction</h2>
              <p className="text-sm text-slate-600 leading-relaxed">
                Drop any .apk binary and OpenPlay extracts package ID, icon, permissions, ABIs, SDK targets, and SHA-256 checksum automatically.
              </p>
            </div>
            <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-2">
              <h2 className="text-base font-bold text-slate-900">02. Version History &amp; Auto-Updates</h2>
              <p className="text-sm text-slate-600 leading-relaxed">
                Every new APK build archives a clean version entry and surfaces an instant Update prompt inside visitors&apos; Install buttons.
              </p>
            </div>
            <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-2">
              <h2 className="text-base font-bold text-slate-900">03. Live Console &amp; Reviews QA</h2>
              <p className="text-sm text-slate-600 leading-relaxed">
                Track verified installs across releases, unpublish or archive versions anytime, and reply directly to user ratings in real time.
              </p>
            </div>
          </section>
        </main>

        <AuthModal
          isOpen={authModalOpen}
          initialMode="developer"
          onClose={() => setAuthModalOpen(false)}
          onSignedIn={(mode) => {
            setDeveloperPortalGate(false);
            setWorkspaceMode(mode);
            setPreviewStorefront(false);
            updateUrlParams({});
            showToast(
              mode === 'developer'
                ? 'Signed in to OpenPlay Developer Console'
                : 'Signed in to OpenPlay Storefront'
            );
          }}
          onGuestBrowseFallback={(name) => {
            setGuestVisitorName(name);
            setDeveloperPortalGate(false);
            updateUrlParams({});
            showToast(`Browsing as ${name}`);
          }}
        />
      </div>
    );
  }

  return (
    <div className="min-h-screen flex flex-col bg-slate-50 text-slate-900">
      {/* Strict 3-Zone Top Bar Contract (Visitor Storefront) */}
      <header className="sticky top-0 z-40 bg-white/95 backdrop-blur-sm border-b border-slate-200">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-8">
          <button
            type="button"
            onClick={() => navigateStoreView('apps')}
            className="text-lg font-extrabold tracking-tight text-slate-900 whitespace-nowrap shrink-0 cursor-pointer"
          >
            OpenPlay
          </button>

          <nav className="hidden md:flex items-center gap-6 text-sm font-medium text-slate-600">
            <button
              type="button"
              onClick={() => navigateStoreView('apps')}
              className={`whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                view === 'apps' ? 'text-emerald-800 font-semibold' : 'hover:text-slate-900'
              }`}
            >
              Apps
            </button>
            <button
              type="button"
              onClick={() => navigateStoreView('games')}
              className={`whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                view === 'games' ? 'text-emerald-800 font-semibold' : 'hover:text-slate-900'
              }`}
            >
              Games
            </button>
            <button
              type="button"
              onClick={() => navigateStoreView('kids')}
              className={`whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                view === 'kids' ? 'text-emerald-800 font-semibold' : 'hover:text-slate-900'
              }`}
            >
              Kids
            </button>
            <button
              type="button"
              onClick={() => navigateStoreView('charts')}
              className={`whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                view === 'charts' ? 'text-emerald-800 font-semibold' : 'hover:text-slate-900'
              }`}
            >
              Top Charts
            </button>
            <button
              type="button"
              onClick={() => navigateStoreView('library')}
              className={`whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                view === 'library' ? 'text-emerald-800 font-semibold' : 'hover:text-slate-900'
              }`}
            >
              {updatesCount > 0 ? `My Library (${updatesCount})` : 'My Library'}
            </button>
          </nav>

          <div className="shrink-0">
            {user && workspaceMode === 'developer' && previewStorefront ? (
              <button
                type="button"
                onClick={() => setPreviewStorefront(false)}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded-lg transition-colors whitespace-nowrap shrink-0"
              >
                <Code2 className="w-3.5 h-3.5" />
                Developer Console
              </button>
            ) : user ? (
              <button
                type="button"
                onClick={() => void logoutUser()}
                title="Sign out"
                className="inline-flex items-center gap-2 px-3.5 py-2 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg transition-colors whitespace-nowrap shrink-0"
              >
                <UserIcon className="w-3.5 h-3.5 text-emerald-700" />
                <span className="max-w-[110px] truncate">{activeAccountLabel}</span>
                <LogOut className="w-3.5 h-3.5 text-slate-500" />
              </button>
            ) : (
              <button
                type="button"
                onClick={() => openAuthModal('visitor')}
                className="px-4 py-2 text-xs font-semibold text-white bg-emerald-700 hover:bg-emerald-800 rounded-lg transition-colors whitespace-nowrap shrink-0"
              >
                {guestVisitorName ? `Visitor: ${guestVisitorName}` : 'Sign in'}
              </button>
            )}
          </div>
        </div>
      </header>

      {/* Mobile Bottom Compact Nav */}
      <div className="md:hidden border-b border-slate-200 bg-white px-4 py-2 flex items-center justify-between gap-2 overflow-x-auto">
        {(
          [
            ['apps', 'Apps'],
            ['games', 'Games'],
            ['kids', 'Kids'],
            ['charts', 'Charts'],
            ['library', updatesCount > 0 ? `Library (${updatesCount})` : 'Library'],
          ] as const
        ).map(([key, label]) => (
          <button
            key={key}
            type="button"
            onClick={() => navigateStoreView(key)}
            className={`px-3 py-1.5 text-xs font-medium rounded-md whitespace-nowrap shrink-0 ${
              view === key ? 'bg-emerald-50 text-emerald-800' : 'text-slate-600'
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      {/* Main Content */}
      <main className="flex-1">
        {view === 'library' ? (
          <LibraryAndStudioView
            user={user}
            apps={apps}
            libraryMap={libraryMap}
            localInstalledVersions={localInstalledVersions}
            onSelectApp={openAppDetail}
            onBrowseApps={() => navigateStoreView('apps')}
            onInstallApp={handleInstallApp}
            onRemoveFromLibrary={handleRemoveFromLibrary}
          />
        ) : view === 'detail' && selectedApp ? (
          <AppDetailView
            app={selectedApp}
            allApps={apps}
            user={user}
            libraryEntry={libraryMap[selectedApp.id]}
            localInstalledVersionCode={localInstalledVersions[selectedApp.id]}
            onBack={() => navigateStoreView('apps')}
            onSelectApp={openAppDetail}
            onSelectDeveloper={openDeveloperPage}
            onRequestAuth={() => openAuthModal('visitor')}
            onGoPublishUpdate={() => void handleOpenDeveloperPortal('publish')}
            onInstallApp={handleInstallApp}
            onToggleWishlist={handleToggleWishlist}
            onRemoveFromLibrary={handleRemoveFromLibrary}
            onShareApp={handleShareApp}
          />
        ) : view === 'developer' && selectedDev ? (
          <div className="max-w-6xl mx-auto px-4 sm:px-6 py-8 space-y-6">
            <button
              type="button"
              onClick={() => navigateStoreView('apps')}
              className="inline-flex items-center gap-2 text-sm font-medium text-slate-600 hover:text-slate-900 transition-colors"
            >
              <ArrowLeft className="w-4 h-4" />
              Back to OpenPlay
            </button>

            <section className="bg-white border border-slate-200 rounded-xl p-6 sm:p-8 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <div>
                <p className="text-xs font-medium text-emerald-800">Developer Studio</p>
                <h1 className="text-2xl sm:text-3xl font-bold text-slate-900 mt-1">
                  {selectedDev.name}
                </h1>
                <p className="text-xs text-slate-500 mt-1 tabular-nums">
                  {developerApps.length} published {developerApps.length === 1 ? 'app' : 'apps'} ·{' '}
                  {formatDownloads(
                    developerApps.reduce((s, a) => s + a.downloads, 0)
                  )}{' '}
                  total installs
                </p>
              </div>
            </section>

            {developerApps.length === 0 ? (
              <div className="bg-white border border-slate-200 rounded-xl p-12 text-center text-sm text-slate-500">
                No public apps found for this developer.
              </div>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-6">
                {developerApps.map((app) => {
                  const avg =
                    app.ratingCount > 0 ? (app.ratingSum / app.ratingCount).toFixed(1) : 'New';
                  const { state: installState } = getAppInstallState(
                    app,
                    libraryMap[app.id],
                    localInstalledVersions[app.id]
                  );
                  return (
                    <article
                      key={app.id}
                      className="bg-white border border-slate-200 rounded-xl p-5 flex flex-col justify-between gap-4"
                    >
                      <button
                        type="button"
                        onClick={() => openAppDetail(app.id)}
                        className="flex items-start gap-4 text-left"
                      >
                        <AppIcon src={app.iconDataUrl} name={app.name} sizeClass="w-16 h-16 rounded-2xl" />
                        <div className="min-w-0 flex-1">
                          <h3 className="text-base font-semibold text-slate-900 truncate">
                            {app.name}
                          </h3>
                          <p className="text-xs text-slate-500 truncate mt-0.5">
                            {app.category} · v{app.versionName}
                          </p>
                          <p className="text-xs text-slate-600 line-clamp-2 mt-2">{app.summary}</p>
                        </div>
                      </button>
                      <div className="flex items-center justify-between gap-2 pt-3 border-t border-slate-100 text-xs text-slate-500 tabular-nums">
                        <span>
                          {avg} ★ · {formatDownloads(app.downloads)} installs
                        </span>
                        <button
                          type="button"
                          onClick={() => void handleInstallApp(app)}
                          className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg transition-colors whitespace-nowrap shrink-0 ${
                            installState === 'update_available'
                              ? 'bg-emerald-700 text-white hover:bg-emerald-800'
                              : installState === 'installed'
                                ? 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                                : 'bg-emerald-50 text-emerald-800 hover:bg-emerald-100'
                          }`}
                        >
                          {installState === 'update_available' ? (
                            <>
                              <RefreshCw className="w-3.5 h-3.5" />
                              Update
                            </>
                          ) : installState === 'installed' ? (
                            <>
                              <Check className="w-3.5 h-3.5" />
                              Installed
                            </>
                          ) : (
                            <>
                              <Download className="w-3.5 h-3.5" />
                              Install
                            </>
                          )}
                        </button>
                      </div>
                    </article>
                  );
                })}
              </div>
            )}
          </div>
        ) : view === 'charts' ? (
          <div className="max-w-5xl mx-auto px-4 sm:px-6 py-8 space-y-6">
            <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
              <div>
                <h1 className="text-2xl sm:text-3xl font-bold text-slate-900">OpenPlay Top Charts</h1>
                <p className="text-sm text-slate-600 mt-1">
                  Live rankings powered by verified downloads and user reviews.
                </p>
              </div>
              <button
                type="button"
                onClick={() => navigateStoreView('library')}
                className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold text-white bg-emerald-700 hover:bg-emerald-800 rounded-lg transition-colors self-start"
              >
                <Download className="w-3.5 h-3.5" />
                {updatesCount > 0 ? `My Updates (${updatesCount})` : 'My Library'}
              </button>
            </div>

            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg self-start">
                {(
                  [
                    ['top_free', 'Top Free'],
                    ['top_rated', 'Top Rated'],
                    ['trending', 'Recently Updated'],
                  ] as const
                ).map(([key, label]) => (
                  <button
                    key={key}
                    type="button"
                    onClick={() => setChartTab(key)}
                    className={`px-3.5 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                      chartTab === key
                        ? 'bg-white text-slate-900 shadow-xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>

              <select
                value={chartCategory}
                onChange={(e) => setChartCategory(e.target.value as 'All' | AppCategory)}
                className="px-3 py-2 text-xs font-medium bg-white border border-slate-200 rounded-lg self-start sm:self-auto"
              >
                <option value="All">All Categories</option>
                {APP_CATEGORIES.map((cat) => (
                  <option key={cat} value={cat}>
                    {cat}
                  </option>
                ))}
              </select>
            </div>

            {topChartApps.length === 0 ? (
              <div className="bg-white border border-slate-200 rounded-xl p-12 text-center space-y-3">
                <h2 className="text-base font-semibold text-slate-900">No apps ranked yet</h2>
                <p className="text-sm text-slate-500">
                  Publish your first APK to populate live charts in real time.
                </p>
              </div>
            ) : (
              <div className="bg-white border border-slate-200 rounded-xl divide-y divide-slate-200">
                {topChartApps.map((app, index) => {
                  const avg =
                    app.ratingCount > 0 ? (app.ratingSum / app.ratingCount).toFixed(1) : 'New';
                  const { state: installState } = getAppInstallState(
                    app,
                    libraryMap[app.id],
                    localInstalledVersions[app.id]
                  );
                  return (
                    <div
                      key={app.id}
                      className="p-4 sm:p-5 flex items-center justify-between gap-4 hover:bg-slate-50/70 transition-colors"
                    >
                      <button
                        type="button"
                        onClick={() => openAppDetail(app.id)}
                        className="flex items-center gap-4 min-w-0 text-left flex-1"
                      >
                        <span className="w-7 text-sm font-bold text-slate-400 tabular-nums shrink-0">
                          {String(index + 1).padStart(2, '0')}.
                        </span>
                        <AppIcon src={app.iconDataUrl} name={app.name} sizeClass="w-12 h-12 rounded-xl" />
                        <div className="min-w-0">
                          <h3 className="text-sm sm:text-base font-semibold text-slate-900 truncate">
                            {app.name}
                          </h3>
                          <p className="text-xs text-slate-500 truncate mt-0.5 tabular-nums">
                            {app.publisherName} · {app.category} · {avg} ★ · {formatDownloads(app.downloads)} installs
                          </p>
                        </div>
                      </button>

                      <button
                        type="button"
                        onClick={() => void handleInstallApp(app)}
                        className={`inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-lg transition-colors whitespace-nowrap shrink-0 ${
                          installState === 'update_available'
                            ? 'bg-emerald-700 text-white hover:bg-emerald-800'
                            : installState === 'installed'
                              ? 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                              : 'bg-emerald-50 text-emerald-800 hover:bg-emerald-100'
                        }`}
                      >
                        {installState === 'update_available' ? (
                          <>
                            <RefreshCw className="w-3.5 h-3.5" />
                            Update
                          </>
                        ) : installState === 'installed' ? (
                          <>
                            <Check className="w-3.5 h-3.5" />
                            Installed
                          </>
                        ) : (
                          <>
                            <Download className="w-3.5 h-3.5" />
                            Install
                          </>
                        )}
                      </button>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        ) : (
          /* Apps / Games / Kids Storefront */
          <div className="max-w-7xl mx-auto px-4 sm:px-6 py-8 space-y-10">
            {/* Hero Showcase */}
            <section className="grid grid-cols-1 lg:grid-cols-12 bg-white border border-slate-200 rounded-xl overflow-hidden items-stretch">
              <div className="lg:col-span-6 p-6 sm:p-10 flex flex-col justify-center space-y-5">
                <p className="text-xs font-medium text-emerald-800 tracking-wide">
                  OpenPlay — Real-Time Android App Store
                </p>
                <h1 className="text-3xl sm:text-4xl font-extrabold text-slate-900 tracking-tight leading-tight">
                  {view === 'games'
                    ? 'OpenPlay Games: Real APKs, zero fake listings.'
                    : view === 'kids'
                      ? 'OpenPlay Kids: Family-rated Android apps.'
                      : 'OpenPlay: Discover and install real Android APKs.'}
                </h1>
                <p className="text-sm sm:text-base text-slate-600 leading-relaxed max-w-xl">
                  Browse live Android builds, install verified APKs in one tap, receive automatic real-time updates, and share verified reviews.
                </p>
                <div className="flex flex-wrap items-center gap-3 pt-1">
                  <button
                    type="button"
                    onClick={() => navigateStoreView(updatesCount > 0 ? 'library' : 'charts')}
                    className="inline-flex items-center gap-2 px-5 py-2.5 text-sm font-semibold text-white bg-emerald-700 hover:bg-emerald-800 rounded-lg transition-colors whitespace-nowrap"
                  >
                    {updatesCount > 0 ? (
                      <>
                        <RefreshCw className="w-4 h-4" />
                        Update {updatesCount} Installed {updatesCount === 1 ? 'App' : 'Apps'}
                      </>
                    ) : (
                      <>
                        <Download className="w-4 h-4" />
                        Browse Top Charts
                      </>
                    )}
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleOpenDeveloperPortal('overview')}
                    className="inline-flex items-center gap-2 px-5 py-2.5 text-sm font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg transition-colors whitespace-nowrap"
                  >
                    <Code2 className="w-4 h-4" />
                    {user ? 'Developer Console' : 'Developer Login'}
                  </button>
                </div>
              </div>

              <div className="lg:col-span-6 relative min-h-[240px]">
                <img
                  src="/src/assets/images/store_hero_banner_1797774746725.jpg"
                  alt="Android devices running apps from OpenPlay"
                  referrerPolicy="no-referrer"
                  className="w-full h-full object-cover"
                />
              </div>
            </section>

            {/* Real-Time Store KPI Strip (strictly computed from Firestore) */}
            <section className="grid grid-cols-1 sm:grid-cols-3 gap-4">
              <div className="bg-white border border-slate-200 rounded-xl px-5 py-4">
                <p className="text-xs text-slate-500">Published APKs</p>
                <p className="text-2xl font-bold text-slate-900 tabular-nums mt-0.5">
                  {apps.length}
                </p>
              </div>
              <div className="bg-white border border-slate-200 rounded-xl px-5 py-4">
                <p className="text-xs text-slate-500">Verified Downloads</p>
                <p className="text-2xl font-bold text-slate-900 tabular-nums mt-0.5">
                  {formatDownloads(totalInstalls)}
                </p>
              </div>
              <div className="bg-white border border-slate-200 rounded-xl px-5 py-4">
                <p className="text-xs text-slate-500">Active Publishers</p>
                <p className="text-2xl font-bold text-slate-900 tabular-nums mt-0.5">
                  {uniquePublishersCount}
                </p>
              </div>
            </section>

            {/* Search (with Live Autocomplete) & Store Section Controls */}
            <section className="space-y-4">
              <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
                <div className="relative flex-1 max-w-md">
                  <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    type="search"
                    value={searchQuery}
                    onFocus={() => setSearchFocused(true)}
                    onBlur={() => setTimeout(() => setSearchFocused(false), 180)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' && searchQuery.trim()) {
                        recordSearchTerm(searchQuery);
                        setSearchFocused(false);
                      }
                    }}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder="Search OpenPlay apps, packages, or developers..."
                    className="w-full pl-10 pr-4 py-2 text-sm bg-white border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-700"
                  />

                  {searchFocused && (searchSuggestions.length > 0 || (!searchQuery && recentSearches.length > 0)) && (
                    <div className="absolute left-0 right-0 top-full mt-1.5 z-30 bg-white border border-slate-200 rounded-xl shadow-lg overflow-hidden">
                      {searchQuery.trim() ? (
                        <div className="divide-y divide-slate-100">
                          {searchSuggestions.map((item) => (
                            <button
                              key={item.id}
                              type="button"
                              onMouseDown={() => {
                                recordSearchTerm(item.name);
                                openAppDetail(item.id);
                              }}
                              className="w-full px-4 py-2.5 flex items-center gap-3 text-left hover:bg-slate-50 transition-colors"
                            >
                              <AppIcon src={item.iconDataUrl} name={item.name} sizeClass="w-9 h-9 rounded-lg" />
                              <div className="min-w-0 flex-1">
                                <p className="text-sm font-medium text-slate-900 truncate">
                                  {item.name}
                                </p>
                                <p className="text-xs text-slate-500 truncate">
                                  {item.publisherName} · {item.category}
                                </p>
                              </div>
                            </button>
                          ))}
                        </div>
                      ) : (
                        <div className="p-2">
                          <div className="flex items-center justify-between px-2 py-1 text-xs text-slate-400">
                            <span>Recent searches</span>
                            <button
                              type="button"
                              onMouseDown={() => {
                                setRecentSearches([]);
                                localStorage.removeItem(RECENT_SEARCH_KEY);
                              }}
                              className="hover:text-slate-700"
                            >
                              Clear
                            </button>
                          </div>
                          {recentSearches.map((term) => (
                            <button
                              key={term}
                              type="button"
                              onMouseDown={() => {
                                setSearchQuery(term);
                                setSearchFocused(false);
                              }}
                              className="w-full px-2.5 py-2 flex items-center gap-2 text-xs text-slate-700 hover:bg-slate-50 rounded-lg text-left"
                            >
                              <Clock className="w-3.5 h-3.5 text-slate-400" />
                              <span className="truncate flex-1">{term}</span>
                              <X className="w-3 h-3 text-slate-300" />
                            </button>
                          ))}
                        </div>
                      )}
                    </div>
                  )}
                </div>

                <div className="flex items-center gap-3 self-start md:self-auto">
                  <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg">
                    {(
                      [
                        ['apps', 'Apps'],
                        ['games', 'Games'],
                        ['kids', 'Kids'],
                      ] as const
                    ).map(([key, label]) => (
                      <button
                        key={key}
                        type="button"
                        onClick={() => navigateStoreView(key)}
                        className={`px-3 py-1 text-xs font-medium rounded-md transition-colors ${
                          view === key
                            ? 'bg-white text-slate-900 shadow-xs'
                            : 'text-slate-600 hover:text-slate-900'
                        }`}
                      >
                        {label}
                      </button>
                    ))}
                  </div>

                  <select
                    value={sortMode}
                    onChange={(e) => setSortMode(e.target.value as SortMode)}
                    className="px-3 py-2 text-xs font-medium bg-white border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-700"
                  >
                    <option value="newest">Newest Releases</option>
                    <option value="downloads">Most Installed</option>
                    <option value="rating">Top Rated</option>
                  </select>
                </div>
              </div>

              {view === 'apps' && (
                <div className="flex items-center gap-1.5 overflow-x-auto pb-1">
                  {(['All', ...APP_CATEGORIES] as const).map((cat) => (
                    <button
                      key={cat}
                      type="button"
                      onClick={() => setSelectedCategory(cat)}
                      className={`px-3.5 py-1.5 text-xs font-medium rounded-lg transition-colors whitespace-nowrap shrink-0 ${
                        selectedCategory === cat
                          ? 'bg-emerald-700 text-white'
                          : 'bg-white border border-slate-200 text-slate-700 hover:bg-slate-100'
                      }`}
                    >
                      {cat}
                    </button>
                  ))}
                </div>
              )}
            </section>

            {/* App Catalog Grid */}
            <section className="space-y-4">
              <div className="flex items-center justify-between">
                <h2 className="text-xl font-bold text-slate-900">
                  {view === 'games'
                    ? 'Games on OpenPlay'
                    : view === 'kids'
                      ? 'Kids & Family Apps'
                      : selectedCategory === 'All'
                        ? 'All Published Apps'
                        : selectedCategory}
                </h2>
                <span className="text-xs text-slate-500 tabular-nums">
                  {filteredApps.length} {filteredApps.length === 1 ? 'app' : 'apps'}
                </span>
              </div>

              {appsLoading ? (
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-6">
                  {[1, 2, 3].map((n) => (
                    <div
                      key={n}
                      className="h-44 bg-white border border-slate-200 rounded-xl p-5 animate-pulse"
                    />
                  ))}
                </div>
              ) : filteredApps.length === 0 ? (
                <div className="bg-white border border-slate-200 rounded-xl p-12 text-center space-y-4">
                  <div className="mx-auto w-12 h-12 rounded-xl bg-emerald-50 text-emerald-700 flex items-center justify-center">
                    <Package className="w-6 h-6" />
                  </div>
                  <h3 className="text-lg font-semibold text-slate-900">
                    {apps.length === 0
                      ? 'No apps published on OpenPlay yet'
                      : view === 'games'
                        ? 'No games published yet'
                        : view === 'kids'
                          ? 'No family-rated apps yet'
                          : 'No matching apps found'}
                  </h3>
                  <p className="text-sm text-slate-600 max-w-md mx-auto">
                    {apps.length === 0
                      ? 'OpenPlay runs on real APK uploads only—zero fake listings. Drop an .apk file to publish the very first live app.'
                      : 'Try clearing your search query, switching sections, or publishing a new APK.'}
                  </p>
                  {apps.length === 0 && (
                    <button
                      type="button"
                      onClick={() => void handleOpenDeveloperPortal('publish')}
                      className="inline-flex items-center gap-2 px-5 py-2.5 text-sm font-semibold text-white bg-emerald-700 hover:bg-emerald-800 rounded-lg transition-colors"
                    >
                      <Code2 className="w-4 h-4" />
                      {user ? 'Open Developer Console to Publish' : 'Developer Login to Publish First APK'}
                    </button>
                  )}
                </div>
              ) : (
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-6">
                  {filteredApps.map((app) => {
                    const avg =
                      app.ratingCount > 0
                        ? (app.ratingSum / app.ratingCount).toFixed(1)
                        : 'New';
                    const { state: installState } = getAppInstallState(
                      app,
                      libraryMap[app.id],
                      localInstalledVersions[app.id]
                    );
                    return (
                      <article
                        key={app.id}
                        className="bg-white border border-slate-200 rounded-xl p-5 flex flex-col justify-between gap-4 hover:-translate-y-0.5 hover:shadow-sm transition-all"
                      >
                        <button
                          type="button"
                          onClick={() => openAppDetail(app.id)}
                          className="flex items-start gap-4 text-left"
                        >
                          <AppIcon src={app.iconDataUrl} name={app.name} sizeClass="w-16 h-16 rounded-2xl" />
                          <div className="min-w-0 flex-1">
                            <h3 className="text-base font-semibold text-slate-900 truncate">
                              {app.name}
                            </h3>
                            <p className="text-xs text-slate-500 truncate mt-0.5">
                              {app.publisherName} · {app.category}
                            </p>
                            <p className="text-xs text-slate-600 line-clamp-2 mt-2 leading-relaxed">
                              {app.summary}
                            </p>
                          </div>
                        </button>

                        <div className="flex items-center justify-between gap-2 pt-3 border-t border-slate-100 text-xs text-slate-500 tabular-nums">
                          <div className="flex items-center gap-2 min-w-0 truncate">
                            <span className="inline-flex items-center gap-1 font-medium text-slate-700">
                              {avg}
                              <Star className="w-3.5 h-3.5 fill-emerald-700 text-emerald-700" />
                            </span>
                            <span aria-hidden="true">·</span>
                            <span>{formatBytes(app.sizeBytes)}</span>
                            <span aria-hidden="true">·</span>
                            <span>{formatDownloads(app.downloads)} installs</span>
                          </div>

                          <button
                            type="button"
                            onClick={() => void handleInstallApp(app)}
                            className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg transition-colors whitespace-nowrap shrink-0 ${
                              installState === 'update_available'
                                ? 'bg-emerald-700 text-white hover:bg-emerald-800'
                                : installState === 'installed'
                                  ? 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                                  : 'bg-emerald-50 text-emerald-800 hover:bg-emerald-100'
                            }`}
                          >
                            {installState === 'update_available' ? (
                              <>
                                <RefreshCw className="w-3.5 h-3.5" />
                                Update
                              </>
                            ) : installState === 'installed' ? (
                              <>
                                <Check className="w-3.5 h-3.5" />
                                Installed
                              </>
                            ) : (
                              <>
                                <Download className="w-3.5 h-3.5" />
                                Install
                              </>
                            )}
                          </button>
                        </div>
                      </article>
                    );
                  })}
                </div>
              )}
            </section>
          </div>
        )}
      </main>

      <footer className="border-t border-slate-200 bg-white mt-12">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 py-6 flex flex-col sm:flex-row items-center justify-between gap-4 text-xs text-slate-500">
          <span className="font-semibold text-slate-800">OpenPlay — Real-Time Android App Store</span>
          <div className="flex items-center gap-6">
            <button type="button" onClick={() => navigateStoreView('apps')} className="hover:text-slate-900">
              Apps
            </button>
            <button type="button" onClick={() => navigateStoreView('games')} className="hover:text-slate-900">
              Games
            </button>
            <button type="button" onClick={() => navigateStoreView('kids')} className="hover:text-slate-900">
              Kids
            </button>
            <button type="button" onClick={() => navigateStoreView('charts')} className="hover:text-slate-900">
              Top Charts
            </button>
            <button
              type="button"
              onClick={() => void handleOpenDeveloperPortal('overview')}
              className="hover:text-slate-900 font-medium text-emerald-800"
            >
              Developer Console
            </button>
          </div>
        </div>
      </footer>

      {toastMsg && (
        <div
          role="status"
          className="fixed bottom-5 right-5 z-50 px-4 py-2.5 bg-slate-900 text-white text-xs font-medium rounded-lg shadow-lg"
        >
          {toastMsg}
        </div>
      )}

      <AuthModal
        isOpen={authModalOpen}
        initialMode={authInitialMode}
        onClose={() => setAuthModalOpen(false)}
        onSignedIn={(mode) => {
          setDeveloperPortalGate(false);
          setWorkspaceMode(mode);
          setPreviewStorefront(false);
          updateUrlParams({});
          showToast(
            mode === 'developer'
              ? 'Signed in to OpenPlay Developer Console'
              : 'Signed in to OpenPlay Storefront'
          );
        }}
        onGuestBrowseFallback={(name) => {
          setGuestVisitorName(name);
          showToast(`Browsing as ${name}`);
        }}
      />
    </div>
  );
}

export default function App() {
  return (
    <ErrorBoundary>
      <StorefrontApp />
    </ErrorBoundary>
  );
}
