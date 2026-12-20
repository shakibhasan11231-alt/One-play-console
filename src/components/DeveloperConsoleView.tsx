import React, { useEffect, useMemo, useRef, useState } from 'react';
import { User } from 'firebase/auth';
import {
  collection,
  deleteDoc,
  doc,
  limit,
  onSnapshot,
  query,
  serverTimestamp,
  updateDoc,
  where,
} from 'firebase/firestore';
import {
  Check,
  ChevronDown,
  ChevronUp,
  Copy,
  Download,
  Eye,
  History,
  ImagePlus,
  LayoutDashboard,
  Loader2,
  LogOut,
  MessageSquare,
  Package,
  PackagePlus,
  Pencil,
  RefreshCw,
  Search,
  Send,
  ShieldCheck,
  Star,
  Store,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { db, handleFirestoreError, OperationType } from '../firebase';
import {
  APP_CATEGORIES,
  AppListing,
  AppReview,
  AppVersion,
  BLUEPRINT_LIMITS,
  CONTENT_RATINGS,
  formatBytes,
  formatDownloads,
} from '../types/store';
import { AppCategory, ContentRating } from '../utils/apkParser';
import { compressScreenshotFromFile } from '../utils/imageUtils';
import { AppIcon } from './AppIcon';
import { PublishApkView } from './PublishApkView';

export type ConsoleTab = 'overview' | 'apps' | 'publish' | 'reviews';

interface DeveloperConsoleViewProps {
  user: User;
  studioDisplayName?: string;
  myPublishedApps: AppListing[];
  initialTab?: ConsoleTab;
  onOpenStoreApp: (appId: string) => void;
  onPreviewStorefront: () => void;
  onSwitchToVisitorRole: () => Promise<void>;
  onSignOut: () => Promise<void>;
  onToast: (msg: string) => void;
}

interface ReviewWithApp extends AppReview {
  appName: string;
  appIconDataUrl: string;
}

export const DeveloperConsoleView: React.FC<DeveloperConsoleViewProps> = ({
  user,
  studioDisplayName,
  myPublishedApps,
  initialTab = 'overview',
  onOpenStoreApp,
  onPreviewStorefront,
  onSwitchToVisitorRole,
  onSignOut,
  onToast,
}) => {
  const [tab, setTab] = useState<ConsoleTab>(initialTab);
  const [appFilter, setAppFilter] = useState<'all' | 'published' | 'archived'>('all');
  const [appSearch, setAppSearch] = useState('');
  const [reviewFilter, setReviewFilter] = useState<'all' | 'needs_reply' | 'low_rating'>('all');
  const [reviewsByApp, setReviewsByApp] = useState<Record<string, AppReview[]>>({});
  const [expandedVersionsAppId, setExpandedVersionsAppId] = useState<string | null>(null);
  const [versionsByApp, setVersionsByApp] = useState<Record<string, AppVersion[]>>({});
  const [studioNameInput, setStudioNameInput] = useState(
    studioDisplayName || user.displayName || ''
  );
  const [savingStudioName, setSavingStudioName] = useState(false);
  const [replyDrafts, setReplyDrafts] = useState<Record<string, string>>({});
  const [savingReplyKey, setSavingReplyKey] = useState<string | null>(null);
  const [togglingStatusId, setTogglingStatusId] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [switchingRole, setSwitchingRole] = useState(false);

  // Real-time listing, distribution & mobile gallery screenshot editor state
  const [editingAppId, setEditingAppId] = useState<string | null>(null);
  const [editName, setEditName] = useState('');
  const [editSummary, setEditSummary] = useState('');
  const [editDescription, setEditDescription] = useState('');
  const [editWhatsNew, setEditWhatsNew] = useState('');
  const [editCategory, setEditCategory] = useState<AppCategory>('Tools');
  const [editContentRating, setEditContentRating] = useState<ContentRating>('Everyone');
  const [editStatus, setEditStatus] = useState<'published' | 'archived'>('published');
  const [editScreenshots, setEditScreenshots] = useState<string[]>([]);
  const [uploadingEditShots, setUploadingEditShots] = useState(false);
  const [savingEdit, setSavingEdit] = useState(false);
  const [editError, setEditError] = useState<string | null>(null);
  const editScreenshotInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    setTab(initialTab);
  }, [initialTab]);

  useEffect(() => {
    if (studioDisplayName) {
      setStudioNameInput(studioDisplayName);
    }
  }, [studioDisplayName]);

  // Real-time review inbox listeners across developer's published apps
  const trackedAppsKey = myPublishedApps
    .slice(0, 15)
    .map((a) => a.id)
    .join(',');

  useEffect(() => {
    const tracked = myPublishedApps.slice(0, 15);
    if (tracked.length === 0) {
      setReviewsByApp({});
      return;
    }

    const unsubs = tracked.map((app) => {
      const reviewPath = `apps/${app.id}/reviews`;
      const q = query(
        collection(db, 'apps', app.id, 'reviews'),
        where('status', '==', 'visible'),
        limit(30)
      );
      return onSnapshot(
        q,
        (snap) => {
          const list = snap.docs.map((d) => ({
            ...(d.data() as Omit<AppReview, 'id'>),
            id: d.id,
          }));
          setReviewsByApp((prev) => ({ ...prev, [app.id]: list }));
        },
        (err) => {
          handleFirestoreError(err, OperationType.LIST, reviewPath);
        }
      );
    });

    return () => {
      for (const unsub of unsubs) unsub();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [trackedAppsKey]);

  const allDeveloperReviews = useMemo<ReviewWithApp[]>(() => {
    const appMeta = new Map(myPublishedApps.map((a) => [a.id, a]));
    const flattened: ReviewWithApp[] = [];
    for (const [appId, items] of Object.entries(reviewsByApp)) {
      const app = appMeta.get(appId);
      if (!app) continue;
      for (const rev of items) {
        flattened.push({
          ...rev,
          appName: app.name,
          appIconDataUrl: app.iconDataUrl,
        });
      }
    }
    return flattened.sort(
      (a, b) => (b.createdAt?.toMillis?.() ?? 0) - (a.createdAt?.toMillis?.() ?? 0)
    );
  }, [myPublishedApps, reviewsByApp]);

  const filteredReviews = useMemo(() => {
    return allDeveloperReviews.filter((r) => {
      if (reviewFilter === 'needs_reply') return !r.developerReply?.trim();
      if (reviewFilter === 'low_rating') return r.rating <= 3;
      return true;
    });
  }, [allDeveloperReviews, reviewFilter]);

  const filteredApps = useMemo(() => {
    const term = appSearch.trim().toLowerCase();
    return myPublishedApps.filter((a) => {
      if (appFilter !== 'all' && a.status !== appFilter) return false;
      if (!term) return true;
      return (
        a.name.toLowerCase().includes(term) ||
        a.packageName.toLowerCase().includes(term)
      );
    });
  }, [myPublishedApps, appFilter, appSearch]);

  const metrics = useMemo(() => {
    const liveCount = myPublishedApps.filter((a) => a.status === 'published').length;
    const archivedCount = myPublishedApps.length - liveCount;
    const totalInstalls = myPublishedApps.reduce((s, a) => s + (a.downloads || 0), 0);
    const totalRatingSum = myPublishedApps.reduce((s, a) => s + (a.ratingSum || 0), 0);
    const totalRatingCount = myPublishedApps.reduce((s, a) => s + (a.ratingCount || 0), 0);
    const avgRating =
      totalRatingCount > 0 ? (totalRatingSum / totalRatingCount).toFixed(1) : '—';
    const unansweredCount = allDeveloperReviews.filter(
      (r) => !r.developerReply?.trim()
    ).length;

    return {
      liveCount,
      archivedCount,
      totalInstalls,
      avgRating,
      totalRatingCount,
      unansweredCount,
    };
  }, [myPublishedApps, allDeveloperReviews]);

  const developerLabel =
    studioDisplayName ||
    user.displayName ||
    (user.isAnonymous ? `Guest Studio (${user.uid.slice(0, 6)})` : 'Developer Studio');

  // Real-time version history listener for currently expanded app in My Apps
  useEffect(() => {
    if (!expandedVersionsAppId) return;
    const versionsPath = `apps/${expandedVersionsAppId}/versions`;
    const q = query(
      collection(db, 'apps', expandedVersionsAppId, 'versions'),
      where('publisherId', '==', user.uid),
      limit(20)
    );
    const unsub = onSnapshot(
      q,
      (snap) => {
        const list = snap.docs
          .map((d) => ({
            ...(d.data() as Omit<AppVersion, 'id'>),
            id: d.id,
          }))
          .sort((a, b) => b.versionCode - a.versionCode);
        setVersionsByApp((prev) => ({ ...prev, [expandedVersionsAppId]: list }));
      },
      (err) => {
        handleFirestoreError(err, OperationType.LIST, versionsPath);
      }
    );
    return unsub;
  }, [expandedVersionsAppId, user.uid]);

  const handleSaveStudioName = async (e: React.FormEvent) => {
    e.preventDefault();
    const clean = studioNameInput.trim().slice(0, BLUEPRINT_LIMITS.NAME_MAX);
    if (!clean) return;
    setSavingStudioName(true);
    const path = `users/${user.uid}`;
    try {
      await updateDoc(doc(db, 'users', user.uid), {
        displayName: clean,
        updatedAt: serverTimestamp(),
      });
      onToast(`Developer studio name updated to ${clean}`);
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, path);
    } finally {
      setSavingStudioName(false);
    }
  };

  const handleToggleArchive = async (app: AppListing) => {
    setTogglingStatusId(app.id);
    const nextStatus = app.status === 'published' ? 'archived' : 'published';
    try {
      await updateDoc(doc(db, 'apps', app.id), {
        status: nextStatus,
        updatedAt: serverTimestamp(),
      });
      onToast(
        nextStatus === 'published'
          ? `${app.name} is now live on OpenPlay`
          : `${app.name} moved to Archived`
      );
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `apps/${app.id}`);
    } finally {
      setTogglingStatusId(null);
    }
  };

  const handleDeleteApp = async (app: AppListing) => {
    setDeletingId(app.id);
    try {
      await fetch(`/api/apks/${encodeURIComponent(app.apkFileId)}`, {
        method: 'DELETE',
      }).catch(() => {});
      await deleteDoc(doc(db, 'apps', app.id));
      onToast(`Removed ${app.name} from OpenPlay`);
    } catch (err) {
      handleFirestoreError(err, OperationType.DELETE, `apps/${app.id}`);
    } finally {
      setDeletingId(null);
    }
  };

  const handleCopy = async (key: string, value: string, toastMessage: string) => {
    await navigator.clipboard.writeText(value).catch(() => {});
    setCopiedKey(key);
    onToast(toastMessage);
    setTimeout(() => {
      setCopiedKey((prev) => (prev === key ? null : prev));
    }, 1800);
  };

  const handleSaveReply = async (review: ReviewWithApp) => {
    const draftKey = `${review.appId}_${review.id}`;
    const text = (replyDrafts[draftKey] ?? review.developerReply ?? '')
      .trim()
      .slice(0, BLUEPRINT_LIMITS.COMMENT_MAX);
    setSavingReplyKey(draftKey);
    const path = `apps/${review.appId}/reviews/${review.id}`;
    try {
      await updateDoc(doc(db, 'apps', review.appId, 'reviews', review.id), {
        developerReply: text,
        updatedAt: serverTimestamp(),
      });
      onToast(`Developer reply saved on ${review.appName}`);
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, path);
    } finally {
      setSavingReplyKey(null);
    }
  };

  const openEditPanel = (app: AppListing) => {
    if (editingAppId === app.id) {
      setEditingAppId(null);
      setEditError(null);
      return;
    }
    setEditingAppId(app.id);
    setEditName(app.name);
    setEditSummary(app.summary);
    setEditDescription(app.description);
    setEditWhatsNew(app.whatsNew || '');
    setEditCategory(app.category);
    setEditContentRating(app.contentRating);
    setEditStatus(app.status);
    setEditScreenshots(app.screenshots || []);
    setEditError(null);
  };

  const handleEditAddScreenshots = async (files: FileList | null) => {
    if (!files || files.length === 0) return;
    setUploadingEditShots(true);
    setEditError(null);
    try {
      const remaining = BLUEPRINT_LIMITS.SCREENSHOT_MAX_COUNT - editScreenshots.length;
      const toProcess = Array.from(files).slice(0, Math.max(0, remaining));
      const encoded: string[] = [];
      for (const f of toProcess) {
        if (!f.type.startsWith('image/')) continue;
        const dataUrl = await compressScreenshotFromFile(f);
        if (dataUrl.length <= BLUEPRINT_LIMITS.SCREENSHOT_DATA_URL_MAX) {
          encoded.push(dataUrl);
        }
      }
      if (encoded.length === 0 && toProcess.length > 0) {
        setEditError('Selected image could not be compressed under limit. Try another gallery photo.');
      } else if (encoded.length > 0) {
        setEditScreenshots((prev) =>
          [...prev, ...encoded].slice(0, BLUEPRINT_LIMITS.SCREENSHOT_MAX_COUNT)
        );
      }
    } catch {
      setEditError('Failed to read selected photo from device gallery.');
    } finally {
      setUploadingEditShots(false);
    }
  };

  const handleSaveAppEdits = async (app: AppListing) => {
    setSavingEdit(true);
    setEditError(null);
    const cleanName = (editName.trim() || app.name).slice(0, BLUEPRINT_LIMITS.NAME_MAX);
    const cleanSummary = (editSummary.trim() || app.summary).slice(0, BLUEPRINT_LIMITS.SUMMARY_MAX);
    const cleanDescription = (editDescription.trim() || app.description).slice(
      0,
      BLUEPRINT_LIMITS.DESCRIPTION_MAX
    );
    const cleanWhatsNew = editWhatsNew.trim().slice(0, BLUEPRINT_LIMITS.WHATS_NEW_MAX);
    const validScreenshots = editScreenshots
      .filter((s) => s.length <= BLUEPRINT_LIMITS.SCREENSHOT_DATA_URL_MAX)
      .slice(0, BLUEPRINT_LIMITS.SCREENSHOT_MAX_COUNT);

    const path = `apps/${app.id}`;
    try {
      await updateDoc(doc(db, 'apps', app.id), {
        name: cleanName,
        summary: cleanSummary,
        description: cleanDescription,
        whatsNew: cleanWhatsNew,
        category: editCategory,
        contentRating: editContentRating,
        screenshots: validScreenshots,
        status: editStatus,
        updatedAt: serverTimestamp(),
      });
      setEditingAppId(null);
      onToast(`${cleanName} details synced live on OpenPlay`);
    } catch (err) {
      setEditError(err instanceof Error ? err.message : 'Failed to save listing updates');
      handleFirestoreError(err, OperationType.UPDATE, path);
    } finally {
      setSavingEdit(false);
    }
  };

  const tabTitles: Record<ConsoleTab, string> = {
    overview: 'Studio Overview',
    apps: 'App Releases & APKs',
    publish: 'Release New APK',
    reviews: 'Reviews & QA Inbox',
  };

  return (
    <div className="min-h-screen flex flex-col bg-slate-50 text-slate-900">
      {/* Developer Console Top Header (3-Zone Contract) */}
      <header className="sticky top-0 z-40 bg-slate-900 text-white border-b border-slate-800">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-6">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setTab('overview')}
              className="text-lg font-extrabold tracking-tight text-white whitespace-nowrap shrink-0 cursor-pointer"
            >
              OpenPlay Console
            </button>
            <span className="hidden sm:inline text-slate-600" aria-hidden="true">
              /
            </span>
            <span className="hidden sm:inline text-xs font-medium text-slate-300 truncate">
              {tabTitles[tab]}
            </span>
          </div>

          <div className="flex items-center gap-2.5 shrink-0">
            <button
              type="button"
              onClick={onPreviewStorefront}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-200 bg-slate-800 hover:bg-slate-700 rounded-lg transition-colors whitespace-nowrap shrink-0"
            >
              <Store className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Preview Store</span>
              <span className="sm:hidden">Store</span>
            </button>
            <button
              type="button"
              onClick={() => setTab('publish')}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-emerald-700 hover:bg-emerald-600 rounded-lg transition-colors whitespace-nowrap shrink-0"
            >
              <Upload className="w-3.5 h-3.5" />
              Release APK
            </button>
          </div>
        </div>
      </header>

      {/* Main Developer Workspace: Sidebar + Content Viewport */}
      <div className="flex-1 max-w-7xl w-full mx-auto px-4 sm:px-6 py-6 flex flex-col lg:flex-row gap-6">
        {/* Left Navigation Sidebar */}
        <aside className="lg:w-64 shrink-0 space-y-4">
          <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-4">
            <div className="pb-3 border-b border-slate-100">
              <p className="text-xs text-slate-500">Signed-in Developer</p>
              <p className="text-sm font-semibold text-slate-900 truncate mt-0.5">
                {developerLabel}
              </p>
              <p className="text-xs text-slate-500 truncate mt-0.5">
                {user.isAnonymous ? 'Guest Publisher Session' : user.email || 'Google Developer Account'}
              </p>
            </div>

            <nav className="flex lg:flex-col gap-1 overflow-x-auto pb-1 lg:pb-0">
              {(
                [
                  ['overview', 'Overview', LayoutDashboard, undefined],
                  ['apps', `My Apps (${myPublishedApps.length})`, Package, undefined],
                  ['publish', 'Release APK', Upload, undefined],
                  [
                    'reviews',
                    metrics.unansweredCount > 0
                      ? `Reviews (${metrics.unansweredCount})`
                      : `Reviews (${allDeveloperReviews.length})`,
                    MessageSquare,
                    metrics.unansweredCount > 0,
                  ],
                ] as const
              ).map(([key, label, Icon, highlight]) => (
                <button
                  key={key}
                  type="button"
                  onClick={() => setTab(key)}
                  className={`flex items-center gap-2.5 px-3 py-2 text-xs font-medium rounded-lg transition-colors whitespace-nowrap shrink-0 text-left ${
                    tab === key
                      ? 'bg-slate-900 text-white'
                      : highlight
                        ? 'text-emerald-800 bg-emerald-50 hover:bg-emerald-100'
                        : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
                  }`}
                >
                  <Icon className="w-4 h-4 shrink-0" />
                  <span>{label}</span>
                </button>
              ))}
            </nav>

            <div className="pt-3 border-t border-slate-100 space-y-2">
              <button
                type="button"
                disabled={switchingRole}
                onClick={async () => {
                  setSwitchingRole(true);
                  try {
                    await onSwitchToVisitorRole();
                  } finally {
                    setSwitchingRole(false);
                  }
                }}
                className="w-full flex items-center justify-center gap-2 px-3 py-2 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg transition-colors whitespace-nowrap"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                {switchingRole ? 'Switching...' : 'Switch to Visitor Mode'}
              </button>
              <button
                type="button"
                onClick={() => void onSignOut()}
                className="w-full flex items-center justify-center gap-2 px-3 py-2 text-xs font-medium text-slate-600 hover:text-red-700 hover:bg-red-50 rounded-lg transition-colors whitespace-nowrap"
              >
                <LogOut className="w-3.5 h-3.5" />
                Sign out
              </button>
            </div>
          </div>
        </aside>

        {/* Main Viewport */}
        <section className="flex-1 min-w-0 space-y-6">
          {tab === 'publish' ? (
            <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
              <PublishApkView
                user={user}
                studioDisplayName={developerLabel}
                embeddedInConsole
                onRequestAuth={() => {}}
                onBack={() => setTab('apps')}
                onPublished={(appId) => {
                  onToast('APK release published live on OpenPlay!');
                  setTab('apps');
                  onOpenStoreApp(appId);
                }}
              />
            </div>
          ) : tab === 'overview' ? (
            <div className="space-y-6">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                <div>
                  <h1 className="text-2xl font-bold text-slate-900">Developer Studio Overview</h1>
                  <p className="text-sm text-slate-600 mt-0.5">
                    Real-time release health, verified APK installs, and live user feedback.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setTab('publish')}
                  className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold text-white bg-emerald-700 hover:bg-emerald-800 rounded-lg transition-colors self-start whitespace-nowrap"
                >
                  <Upload className="w-3.5 h-3.5" />
                  Ship New APK
                </button>
              </div>

              {/* Real-Time Developer KPI Strip */}
              <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
                <div className="bg-white border border-slate-200 rounded-xl px-5 py-4">
                  <p className="text-xs text-slate-500">Published Apps</p>
                  <p className="text-2xl font-bold text-slate-900 tabular-nums mt-1">
                    {metrics.liveCount}
                  </p>
                  <p className="text-xs text-slate-500 mt-0.5 tabular-nums">
                    {metrics.archivedCount} archived
                  </p>
                </div>
                <div className="bg-white border border-slate-200 rounded-xl px-5 py-4">
                  <p className="text-xs text-slate-500">Verified Installs</p>
                  <p className="text-2xl font-bold text-slate-900 tabular-nums mt-1">
                    {formatDownloads(metrics.totalInstalls)}
                  </p>
                  <p className="text-xs text-slate-500 mt-0.5">Live download count</p>
                </div>
                <div className="bg-white border border-slate-200 rounded-xl px-5 py-4">
                  <p className="text-xs text-slate-500">Average Rating</p>
                  <p className="text-2xl font-bold text-slate-900 tabular-nums mt-1">
                    {metrics.avgRating} ★
                  </p>
                  <p className="text-xs text-slate-500 mt-0.5 tabular-nums">
                    {metrics.totalRatingCount} total ratings
                  </p>
                </div>
                <div className="bg-white border border-slate-200 rounded-xl px-5 py-4">
                  <p className="text-xs text-slate-500">Unanswered Reviews</p>
                  <p className="text-2xl font-bold text-slate-900 tabular-nums mt-1">
                    {metrics.unansweredCount}
                  </p>
                  <button
                    type="button"
                    onClick={() => setTab('reviews')}
                    className="text-xs font-medium text-emerald-700 hover:underline mt-0.5"
                  >
                    Open Review Inbox
                  </button>
                </div>
              </div>

              {/* Studio Verification & Publisher Display Name */}
              <form
                onSubmit={(e) => void handleSaveStudioName(e)}
                className="bg-white border border-slate-200 rounded-xl p-5 flex flex-col md:flex-row md:items-center justify-between gap-4"
              >
                <div className="space-y-1">
                  <div className="flex items-center gap-2 text-xs font-semibold text-emerald-800">
                    <ShieldCheck className="w-4 h-4 shrink-0" />
                    <span>
                      {user.isAnonymous
                        ? 'Guest Developer Sandbox'
                        : 'Verified Google Developer Account'}
                    </span>
                  </div>
                  <p className="text-xs text-slate-600">
                    New APK releases are automatically signed with SHA-256 verification under your studio name.
                  </p>
                </div>

                <div className="flex items-center gap-2 shrink-0">
                  <input
                    type="text"
                    maxLength={BLUEPRINT_LIMITS.NAME_MAX}
                    value={studioNameInput}
                    onChange={(e) => setStudioNameInput(e.target.value)}
                    placeholder="Developer Studio Name"
                    className="px-3 py-2 text-xs bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-700 focus:bg-white w-48"
                  />
                  <button
                    type="submit"
                    disabled={savingStudioName || !studioNameInput.trim()}
                    className="px-3.5 py-2 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 disabled:opacity-60 rounded-lg transition-colors whitespace-nowrap"
                  >
                    {savingStudioName ? 'Saving...' : 'Save Studio'}
                  </button>
                </div>
              </form>

              {/* Active Releases Table */}
              {myPublishedApps.length === 0 ? (
                <div className="bg-white border border-slate-200 rounded-xl p-12 text-center space-y-4">
                  <div className="mx-auto w-12 h-12 rounded-xl bg-slate-100 text-slate-700 flex items-center justify-center">
                    <PackagePlus className="w-6 h-6" />
                  </div>
                  <h2 className="text-lg font-semibold text-slate-900">
                    Publish your first Android APK
                  </h2>
                  <p className="text-sm text-slate-600 max-w-md mx-auto">
                    Drop an .apk file in Release APK. OpenPlay automatically extracts the app icon, package ID, permissions, SDK levels, and checksum, and pushes updates to visitors in real time.
                  </p>
                  <button
                    type="button"
                    onClick={() => setTab('publish')}
                    className="inline-flex items-center gap-2 px-5 py-2.5 text-sm font-semibold text-white bg-emerald-700 hover:bg-emerald-800 rounded-lg transition-colors"
                  >
                    <Upload className="w-4 h-4" />
                    Release First APK
                  </button>
                </div>
              ) : (
                <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
                  <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between gap-4">
                    <h2 className="text-sm font-semibold text-slate-900">
                      Published Release Matrix
                    </h2>
                    <button
                      type="button"
                      onClick={() => setTab('apps')}
                      className="text-xs font-semibold text-emerald-700 hover:underline"
                    >
                      Manage All Releases
                    </button>
                  </div>

                  <div className="overflow-x-auto">
                    <table className="w-full text-left border-collapse">
                      <thead>
                        <tr className="border-b border-slate-200 text-xs font-medium text-slate-500 bg-slate-50/70">
                          <th className="py-3 px-5">Application</th>
                          <th className="py-3 px-4">Version</th>
                          <th className="py-3 px-4">Android Target</th>
                          <th className="py-3 px-4 text-right">Installs</th>
                          <th className="py-3 px-4 text-right">Rating</th>
                          <th className="py-3 px-4">Status</th>
                          <th className="py-3 px-5 text-right">Actions</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-200 text-xs">
                        {myPublishedApps.map((app) => {
                          const avg =
                            app.ratingCount > 0
                              ? (app.ratingSum / app.ratingCount).toFixed(1)
                              : '—';
                          return (
                            <tr key={app.id} className="hover:bg-slate-50/70">
                              <td className="py-3.5 px-5">
                                <div className="flex items-center gap-3 min-w-0">
                                  <AppIcon
                                    src={app.iconDataUrl}
                                    name={app.name}
                                    sizeClass="w-10 h-10 rounded-lg"
                                  />
                                  <div className="min-w-0">
                                    <p className="font-semibold text-slate-900 truncate max-w-[180px]">
                                      {app.name}
                                    </p>
                                    <p className="font-mono text-[11px] text-slate-500 truncate max-w-[180px]">
                                      {app.packageName}
                                    </p>
                                  </div>
                                </div>
                              </td>
                              <td className="py-3.5 px-4 font-mono tabular-nums text-slate-700 whitespace-nowrap">
                                v{app.versionName} ({app.versionCode})
                              </td>
                              <td className="py-3.5 px-4 text-slate-600 whitespace-nowrap">
                                {app.minAndroidVersion} · SDK {app.targetSdk}
                              </td>
                              <td className="py-3.5 px-4 text-right font-mono tabular-nums text-slate-900">
                                {formatDownloads(app.downloads)}
                              </td>
                              <td className="py-3.5 px-4 text-right tabular-nums text-slate-700 whitespace-nowrap">
                                {avg} ★ ({app.ratingCount})
                              </td>
                              <td className="py-3.5 px-4 whitespace-nowrap">
                                <span
                                  className={`font-medium ${
                                    app.status === 'published'
                                      ? 'text-emerald-700'
                                      : 'text-amber-700'
                                  }`}
                                >
                                  {app.status === 'published' ? 'Live' : 'Archived'}
                                </span>
                              </td>
                              <td className="py-3.5 px-5 text-right whitespace-nowrap">
                                <div className="inline-flex items-center gap-2">
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setTab('apps');
                                      if (editingAppId !== app.id) {
                                        openEditPanel(app);
                                      }
                                    }}
                                    className="font-medium text-slate-700 hover:text-slate-900"
                                  >
                                    Edit
                                  </button>
                                  <span className="text-slate-300" aria-hidden="true">
                                    ·
                                  </span>
                                  <button
                                    type="button"
                                    onClick={() => setTab('publish')}
                                    className="font-semibold text-emerald-700 hover:underline"
                                  >
                                    Push Update
                                  </button>
                                  <span className="text-slate-300" aria-hidden="true">
                                    ·
                                  </span>
                                  <button
                                    type="button"
                                    onClick={() => onOpenStoreApp(app.id)}
                                    className="font-medium text-slate-600 hover:text-slate-900"
                                  >
                                    Store
                                  </button>
                                </div>
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}
            </div>
          ) : tab === 'apps' ? (
            <div className="space-y-5">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                <div>
                  <h1 className="text-2xl font-bold text-slate-900">App Releases & APKs</h1>
                  <p className="text-sm text-slate-600 mt-0.5">
                    Push new APK builds to trigger real-time updates for installed users, or manage listing visibility.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setTab('publish')}
                  className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold text-white bg-emerald-700 hover:bg-emerald-800 rounded-lg transition-colors self-start whitespace-nowrap"
                >
                  <Upload className="w-3.5 h-3.5" />
                  Release APK
                </button>
              </div>

              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="relative flex-1 max-w-sm">
                  <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    type="search"
                    value={appSearch}
                    onChange={(e) => setAppSearch(e.target.value)}
                    placeholder="Filter by app name or package ID..."
                    className="w-full pl-9 pr-3 py-2 text-xs bg-white border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-700"
                  />
                </div>

                <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg self-start">
                  {(
                    [
                      ['all', 'All'],
                      ['published', 'Live'],
                      ['archived', 'Archived'],
                    ] as const
                  ).map(([key, label]) => (
                    <button
                      key={key}
                      type="button"
                      onClick={() => setAppFilter(key)}
                      className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors ${
                        appFilter === key
                          ? 'bg-white text-slate-900 shadow-xs'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </div>

              {filteredApps.length === 0 ? (
                <div className="bg-white border border-slate-200 rounded-xl p-10 text-center space-y-3">
                  <h2 className="text-base font-semibold text-slate-900">No matching APK releases</h2>
                  <p className="text-sm text-slate-500">
                    Upload a new Android .apk file to publish on OpenPlay.
                  </p>
                </div>
              ) : (
                <div className="space-y-4">
                  {filteredApps.map((app) => {
                    const avg =
                      app.ratingCount > 0
                        ? (app.ratingSum / app.ratingCount).toFixed(1)
                        : 'New';
                    const storeLink = `${window.location.origin}/?app=${encodeURIComponent(app.id)}`;
                    return (
                      <article
                        key={app.id}
                        className="bg-white border border-slate-200 rounded-xl p-5 space-y-4"
                      >
                        <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-4">
                          <div className="flex items-start gap-4 min-w-0">
                            <AppIcon src={app.iconDataUrl} name={app.name} sizeClass="w-16 h-16 rounded-2xl" />
                            <div className="min-w-0 space-y-1">
                              <h2 className="text-lg font-bold text-slate-900 truncate">
                                {app.name}
                              </h2>
                              <p className="text-xs font-mono text-slate-500 truncate">
                                {app.packageName}
                              </p>
                              <div className="flex flex-wrap items-center gap-2 text-xs text-slate-600 tabular-nums">
                                <span
                                  className={`font-semibold ${
                                    app.status === 'published'
                                      ? 'text-emerald-700'
                                      : 'text-amber-700'
                                  }`}
                                >
                                  {app.status === 'published' ? 'Live' : 'Archived'}
                                </span>
                                <span aria-hidden="true">·</span>
                                <span>
                                  v{app.versionName} (Build {app.versionCode})
                                </span>
                                <span aria-hidden="true">·</span>
                                <span>{formatBytes(app.sizeBytes)}</span>
                                <span aria-hidden="true">·</span>
                                <span>{formatDownloads(app.downloads)} installs</span>
                                <span aria-hidden="true">·</span>
                                <span className="inline-flex items-center gap-1">
                                  {avg}
                                  <Star className="w-3 h-3 fill-emerald-700 text-emerald-700" />
                                </span>
                              </div>
                            </div>
                          </div>

                          <div className="flex flex-wrap items-center gap-2 shrink-0">
                            <button
                              type="button"
                              onClick={() => openEditPanel(app)}
                              className={`inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg transition-colors whitespace-nowrap ${
                                editingAppId === app.id
                                  ? 'bg-slate-900 text-white'
                                  : 'text-slate-700 bg-slate-100 hover:bg-slate-200'
                              }`}
                            >
                              <Pencil className="w-3.5 h-3.5" />
                              {editingAppId === app.id ? 'Close Editor' : 'Edit Details'}
                            </button>
                            <button
                              type="button"
                              onClick={() => setTab('publish')}
                              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-emerald-700 hover:bg-emerald-800 rounded-lg transition-colors whitespace-nowrap"
                            >
                              <RefreshCw className="w-3.5 h-3.5" />
                              Push Update APK
                            </button>
                            <button
                              type="button"
                              onClick={() => onOpenStoreApp(app.id)}
                              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg transition-colors whitespace-nowrap"
                            >
                              <Eye className="w-3.5 h-3.5" />
                              Store Page
                            </button>
                          </div>
                        </div>

                        <div className="pt-3 border-t border-slate-100 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs text-slate-600">
                          <div className="flex flex-wrap items-center gap-3 min-w-0">
                            <span className="font-mono text-[11px] text-slate-500 truncate max-w-xs">
                              SHA-256: {app.sha256.slice(0, 16)}...{app.sha256.slice(-8)}
                            </span>
                            <button
                              type="button"
                              onClick={() =>
                                void handleCopy(
                                  `sha_${app.id}`,
                                  app.sha256,
                                  'SHA-256 checksum copied'
                                )
                              }
                              className="inline-flex items-center gap-1 font-medium text-slate-700 hover:text-slate-900"
                            >
                              {copiedKey === `sha_${app.id}` ? (
                                <Check className="w-3.5 h-3.5 text-emerald-700" />
                              ) : (
                                <Copy className="w-3.5 h-3.5" />
                              )}
                              Copy Hash
                            </button>
                            <button
                              type="button"
                              onClick={() =>
                                void handleCopy(
                                  `link_${app.id}`,
                                  storeLink,
                                  'Store deep link copied'
                                )
                              }
                              className="inline-flex items-center gap-1 font-medium text-slate-700 hover:text-slate-900"
                            >
                              {copiedKey === `link_${app.id}` ? (
                                <Check className="w-3.5 h-3.5 text-emerald-700" />
                              ) : (
                                <Copy className="w-3.5 h-3.5" />
                              )}
                              Copy Store Link
                            </button>
                            <button
                              type="button"
                              onClick={() =>
                                setExpandedVersionsAppId((prev) =>
                                  prev === app.id ? null : app.id
                                )
                              }
                              className="inline-flex items-center gap-1 font-medium text-slate-700 hover:text-slate-900"
                            >
                              <History className="w-3.5 h-3.5" />
                              Release History
                              {expandedVersionsAppId === app.id ? (
                                <ChevronUp className="w-3.5 h-3.5" />
                              ) : (
                                <ChevronDown className="w-3.5 h-3.5" />
                              )}
                            </button>
                          </div>

                          <div className="flex items-center gap-2 shrink-0">
                            <button
                              type="button"
                              disabled={togglingStatusId === app.id}
                              onClick={() => void handleToggleArchive(app)}
                              className="px-3 py-1.5 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg transition-colors"
                            >
                              {app.status === 'published' ? 'Unpublish' : 'Republish'}
                            </button>
                            <button
                              type="button"
                              disabled={deletingId === app.id}
                              onClick={() => void handleDeleteApp(app)}
                              className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-medium text-red-700 bg-red-50 hover:bg-red-100 rounded-lg transition-colors"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                              {deletingId === app.id ? 'Removing...' : 'Delete'}
                            </button>
                          </div>
                        </div>

                        {editingAppId === app.id && (
                          <div className="pt-4 border-t border-slate-200 space-y-4">
                            <div className="flex items-center justify-between gap-3">
                              <div>
                                <h3 className="text-sm font-semibold text-slate-900">
                                  Edit Description, Distribution &amp; Screenshots
                                </h3>
                                <p className="text-xs text-slate-500">
                                  Changes sync immediately to the live OpenPlay storefront without re-uploading the APK.
                                </p>
                              </div>
                            </div>

                            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                              <div className="space-y-1">
                                <label className="block text-xs font-medium text-slate-700">
                                  App Name
                                </label>
                                <input
                                  type="text"
                                  maxLength={BLUEPRINT_LIMITS.NAME_MAX}
                                  value={editName}
                                  onChange={(e) => setEditName(e.target.value)}
                                  className="w-full px-3 py-2 text-xs bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-700 focus:bg-white"
                                />
                              </div>

                              <div className="space-y-1">
                                <label className="block text-xs font-medium text-slate-700">
                                  Distribution Category
                                </label>
                                <select
                                  value={editCategory}
                                  onChange={(e) => setEditCategory(e.target.value as AppCategory)}
                                  className="w-full px-3 py-2 text-xs bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-700 focus:bg-white"
                                >
                                  {APP_CATEGORIES.map((cat) => (
                                    <option key={cat} value={cat}>
                                      {cat}
                                    </option>
                                  ))}
                                </select>
                              </div>

                              <div className="space-y-1">
                                <label className="block text-xs font-medium text-slate-700">
                                  Content Rating
                                </label>
                                <select
                                  value={editContentRating}
                                  onChange={(e) =>
                                    setEditContentRating(e.target.value as ContentRating)
                                  }
                                  className="w-full px-3 py-2 text-xs bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-700 focus:bg-white"
                                >
                                  {CONTENT_RATINGS.map((rating) => (
                                    <option key={rating} value={rating}>
                                      {rating}
                                    </option>
                                  ))}
                                </select>
                              </div>

                              <div className="space-y-1">
                                <label className="block text-xs font-medium text-slate-700">
                                  Distribution Status
                                </label>
                                <select
                                  value={editStatus}
                                  onChange={(e) =>
                                    setEditStatus(e.target.value as 'published' | 'archived')
                                  }
                                  className="w-full px-3 py-2 text-xs bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-700 focus:bg-white"
                                >
                                  <option value="published">Published (Live)</option>
                                  <option value="archived">Archived (Hidden)</option>
                                </select>
                              </div>
                            </div>

                            <div className="space-y-1">
                              <div className="flex items-center justify-between gap-2">
                                <label className="block text-xs font-medium text-slate-700">
                                  Short Description (Optional Edit)
                                </label>
                                <span className="text-[11px] text-slate-400 tabular-nums">
                                  {editSummary.length}/{BLUEPRINT_LIMITS.SUMMARY_MAX}
                                </span>
                              </div>
                              <input
                                type="text"
                                maxLength={BLUEPRINT_LIMITS.SUMMARY_MAX}
                                value={editSummary}
                                onChange={(e) => setEditSummary(e.target.value)}
                                placeholder="One-line highlight shown on storefront cards..."
                                className="w-full px-3 py-2 text-xs bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-700 focus:bg-white"
                              />
                            </div>

                            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                              <div className="space-y-1">
                                <div className="flex items-center justify-between gap-2">
                                  <label className="block text-xs font-medium text-slate-700">
                                    Full App Description (Optional Edit)
                                  </label>
                                  <span className="text-[11px] text-slate-400 tabular-nums">
                                    {editDescription.length}/{BLUEPRINT_LIMITS.DESCRIPTION_MAX}
                                  </span>
                                </div>
                                <textarea
                                  rows={3}
                                  maxLength={BLUEPRINT_LIMITS.DESCRIPTION_MAX}
                                  value={editDescription}
                                  onChange={(e) => setEditDescription(e.target.value)}
                                  placeholder="Explain features, distribution notes, and permissions..."
                                  className="w-full px-3 py-2 text-xs bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-700 focus:bg-white resize-y"
                                />
                              </div>

                              <div className="space-y-1">
                                <div className="flex items-center justify-between gap-2">
                                  <label className="block text-xs font-medium text-slate-700">
                                    What&apos;s New / Distribution Notes (Optional)
                                  </label>
                                  <span className="text-[11px] text-slate-400 tabular-nums">
                                    {editWhatsNew.length}/{BLUEPRINT_LIMITS.WHATS_NEW_MAX}
                                  </span>
                                </div>
                                <textarea
                                  rows={3}
                                  maxLength={BLUEPRINT_LIMITS.WHATS_NEW_MAX}
                                  value={editWhatsNew}
                                  onChange={(e) => setEditWhatsNew(e.target.value)}
                                  placeholder="Release notes, changelog, or rollout instructions..."
                                  className="w-full px-3 py-2 text-xs bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-700 focus:bg-white resize-y"
                                />
                              </div>
                            </div>

                            <div className="space-y-2">
                              <div className="flex flex-wrap items-center justify-between gap-2">
                                <div>
                                  <label className="block text-xs font-medium text-slate-700">
                                    App Screenshots (Mobile Gallery / Files · Optional, up to{' '}
                                    {BLUEPRINT_LIMITS.SCREENSHOT_MAX_COUNT})
                                  </label>
                                  <p className="text-[11px] text-slate-500">
                                    Pick screenshots directly from your phone gallery to update the app detail carousel.
                                  </p>
                                </div>
                                <input
                                  ref={editScreenshotInputRef}
                                  type="file"
                                  accept="image/*"
                                  multiple
                                  onChange={(e) => {
                                    void handleEditAddScreenshots(e.target.files);
                                    e.target.value = '';
                                  }}
                                  className="hidden"
                                />
                                {editScreenshots.length < BLUEPRINT_LIMITS.SCREENSHOT_MAX_COUNT && (
                                  <button
                                    type="button"
                                    disabled={uploadingEditShots}
                                    onClick={() => editScreenshotInputRef.current?.click()}
                                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-emerald-800 bg-emerald-50 border border-emerald-200 hover:bg-emerald-100 disabled:opacity-60 rounded-lg transition-colors"
                                  >
                                    {uploadingEditShots ? (
                                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                                    ) : (
                                      <ImagePlus className="w-3.5 h-3.5" />
                                    )}
                                    {uploadingEditShots ? 'Processing...' : 'Upload from Gallery'}
                                  </button>
                                )}
                              </div>

                              {editScreenshots.length > 0 && (
                                <div className="flex items-center gap-3 overflow-x-auto pb-1">
                                  {editScreenshots.map((shot, idx) => (
                                    <div key={idx} className="relative group shrink-0">
                                      <img
                                        src={shot}
                                        alt={`${app.name} screenshot ${idx + 1}`}
                                        className="h-28 w-16 object-cover rounded-lg border border-slate-200 bg-slate-100"
                                      />
                                      <button
                                        type="button"
                                        onClick={() =>
                                          setEditScreenshots((prev) =>
                                            prev.filter((_, i) => i !== idx)
                                          )
                                        }
                                        aria-label="Remove screenshot"
                                        className="absolute top-1 right-1 p-1 bg-slate-900/80 text-white rounded-full opacity-100 sm:opacity-0 sm:group-hover:opacity-100 transition-opacity"
                                      >
                                        <X className="w-3 h-3" />
                                      </button>
                                    </div>
                                  ))}
                                </div>
                              )}
                            </div>

                            {editError && (
                              <div className="px-3 py-2 text-xs text-red-700 bg-red-50 border border-red-200 rounded-lg">
                                {editError}
                              </div>
                            )}

                            <div className="flex items-center justify-end gap-2 pt-1">
                              <button
                                type="button"
                                onClick={() => {
                                  setEditingAppId(null);
                                  setEditError(null);
                                }}
                                className="px-3.5 py-2 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg transition-colors"
                              >
                                Cancel
                              </button>
                              <button
                                type="button"
                                disabled={savingEdit || uploadingEditShots}
                                onClick={() => void handleSaveAppEdits(app)}
                                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-emerald-700 hover:bg-emerald-800 disabled:opacity-60 rounded-lg transition-colors"
                              >
                                {savingEdit && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                                {savingEdit ? 'Saving...' : 'Save Changes Live'}
                              </button>
                            </div>
                          </div>
                        )}

                        {expandedVersionsAppId === app.id && (
                          <div className="pt-3 border-t border-slate-100 space-y-2">
                            <p className="text-xs font-semibold text-slate-900">
                              Published APK Version History
                            </p>
                            {(versionsByApp[app.id] || []).length === 0 ? (
                              <div className="flex items-center justify-between text-xs text-slate-600 py-2">
                                <span className="font-mono">
                                  v{app.versionName} (Build {app.versionCode}) · {formatBytes(app.sizeBytes)} · Current Release
                                </span>
                                <a
                                  href={`/api/apks/${encodeURIComponent(app.apkFileId)}/download?filename=${encodeURIComponent(app.apkFileName)}`}
                                  className="inline-flex items-center gap-1 font-semibold text-emerald-700 hover:underline"
                                >
                                  <Download className="w-3.5 h-3.5" />
                                  APK
                                </a>
                              </div>
                            ) : (
                              <div className="divide-y divide-slate-100">
                                {(versionsByApp[app.id] || []).map((ver) => (
                                  <div
                                    key={ver.id}
                                    className="py-2 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs"
                                  >
                                    <div className="min-w-0">
                                      <p className="font-medium text-slate-900 font-mono tabular-nums">
                                        v{ver.versionName} (Build {ver.versionCode}) · {formatBytes(ver.sizeBytes)} · {ver.minAndroidVersion}
                                      </p>
                                      {ver.whatsNew && (
                                        <p className="text-slate-500 truncate mt-0.5">
                                          {ver.whatsNew}
                                        </p>
                                      )}
                                    </div>
                                    <a
                                      href={`/api/apks/${encodeURIComponent(ver.apkFileId)}/download?filename=${encodeURIComponent(ver.apkFileName)}`}
                                      className="inline-flex items-center gap-1 font-semibold text-emerald-700 hover:underline shrink-0"
                                    >
                                      <Download className="w-3.5 h-3.5" />
                                      Download v{ver.versionName}
                                    </a>
                                  </div>
                                ))}
                              </div>
                            )}
                          </div>
                        )}
                      </article>
                    );
                  })}
                </div>
              )}
            </div>
          ) : (
            /* Real-Time Reviews & Developer Reply Inbox */
            <div className="space-y-5">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                <div>
                  <h1 className="text-2xl font-bold text-slate-900">Reviews & QA Inbox</h1>
                  <p className="text-sm text-slate-600 mt-0.5">
                    Live user ratings across your published APKs. Replies appear instantly on the OpenPlay Storefront.
                  </p>
                </div>

                <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg self-start">
                  {(
                    [
                      ['all', `All (${allDeveloperReviews.length})`],
                      ['needs_reply', `Needs Reply (${metrics.unansweredCount})`],
                      ['low_rating', '1-3 ★'],
                    ] as const
                  ).map(([key, label]) => (
                    <button
                      key={key}
                      type="button"
                      onClick={() => setReviewFilter(key)}
                      className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                        reviewFilter === key
                          ? 'bg-white text-slate-900 shadow-xs'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </div>

              {filteredReviews.length === 0 ? (
                <div className="bg-white border border-slate-200 rounded-xl p-12 text-center space-y-2">
                  <h2 className="text-base font-semibold text-slate-900">
                    {allDeveloperReviews.length === 0
                      ? 'No user reviews yet'
                      : 'No reviews match this filter'}
                  </h2>
                  <p className="text-sm text-slate-500">
                    Reviews submitted by visitors on your app pages appear here in real time.
                  </p>
                </div>
              ) : (
                <div className="space-y-4">
                  {filteredReviews.map((rev) => {
                    const draftKey = `${rev.appId}_${rev.id}`;
                    const currentDraft =
                      replyDrafts[draftKey] ?? rev.developerReply ?? '';
                    return (
                      <div
                        key={draftKey}
                        className="bg-white border border-slate-200 rounded-xl p-5 space-y-4"
                      >
                        <div className="flex items-start justify-between gap-4">
                          <div className="flex items-center gap-3 min-w-0">
                            <AppIcon
                              src={rev.appIconDataUrl}
                              name={rev.appName}
                              sizeClass="w-10 h-10 rounded-lg"
                            />
                            <div className="min-w-0">
                              <button
                                type="button"
                                onClick={() => onOpenStoreApp(rev.appId)}
                                className="text-sm font-semibold text-slate-900 hover:underline truncate block"
                              >
                                {rev.appName}
                              </button>
                              <p className="text-xs text-slate-500">
                                {rev.authorName} · {rev.authorIsGuest ? 'Guest' : 'Verified Google'} ·{' '}
                                <span className="font-semibold text-slate-800 tabular-nums">
                                  {rev.rating} ★
                                </span>
                              </p>
                            </div>
                          </div>
                          <span className="text-xs text-slate-400 tabular-nums shrink-0">
                            {rev.helpfulCount} helpful
                          </span>
                        </div>

                        <p className="text-sm text-slate-700 leading-relaxed">{rev.comment}</p>

                        <div className="pt-3 border-t border-slate-100 flex flex-col sm:flex-row gap-2">
                          <input
                            type="text"
                            maxLength={BLUEPRINT_LIMITS.COMMENT_MAX}
                            value={currentDraft}
                            onChange={(e) =>
                              setReplyDrafts((prev) => ({
                                ...prev,
                                [draftKey]: e.target.value,
                              }))
                            }
                            placeholder="Write an official developer response..."
                            className="flex-1 px-3 py-2 text-xs bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-700 focus:bg-white"
                          />
                          <button
                            type="button"
                            disabled={savingReplyKey === draftKey}
                            onClick={() => void handleSaveReply(rev)}
                            className="inline-flex items-center justify-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 disabled:opacity-60 rounded-lg transition-colors whitespace-nowrap shrink-0"
                          >
                            <Send className="w-3.5 h-3.5" />
                            {savingReplyKey === draftKey
                              ? 'Saving...'
                              : rev.developerReply
                                ? 'Update Reply'
                                : 'Send Reply'}
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}
        </section>
      </div>
    </div>
  );
};
