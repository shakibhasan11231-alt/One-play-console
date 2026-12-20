import React, { useEffect, useMemo, useState } from 'react';
import { User } from 'firebase/auth';
import {
  collection,
  doc,
  getDoc,
  increment,
  limit,
  onSnapshot,
  query,
  serverTimestamp,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import {
  ArrowLeft,
  Bookmark,
  Check,
  Copy,
  Download,
  History,
  Lock,
  MessageSquare,
  RefreshCw,
  Share2,
  ShieldAlert,
  ShieldCheck,
  Star,
  ThumbsUp,
  Trash2,
  Upload,
} from 'lucide-react';
import { db, handleFirestoreError, OperationType } from '../firebase';
import {
  AppListing,
  AppReview,
  AppVersion,
  BLUEPRINT_LIMITS,
  formatBytes,
  formatDownloads,
  getAppInstallState,
  UserLibraryEntry,
} from '../types/store';
import { AppIcon } from './AppIcon';

interface AppDetailViewProps {
  app: AppListing;
  allApps: AppListing[];
  user: User | null;
  libraryEntry?: UserLibraryEntry;
  localInstalledVersionCode?: number;
  onBack: () => void;
  onSelectApp: (appId: string) => void;
  onSelectDeveloper: (publisherId: string, publisherName: string) => void;
  onRequestAuth: () => void;
  onGoPublishUpdate: () => void;
  onInstallApp: (app: AppListing) => Promise<void>;
  onToggleWishlist: (app: AppListing) => Promise<void>;
  onRemoveFromLibrary: (app: AppListing) => Promise<void>;
  onShareApp: (app: AppListing) => Promise<void>;
}

type ReviewSort = 'helpful' | 'newest' | 'highest' | 'lowest';

function deriveDataSafetySignals(permissions: string[]) {
  const perms = permissions.map((p) => p.toUpperCase());
  const signals: { title: string; detail: string }[] = [];

  if (perms.some((p) => p.includes('LOCATION'))) {
    signals.push({
      title: 'Location',
      detail: 'App declares location permission in AndroidManifest.xml.',
    });
  }
  if (perms.some((p) => p.includes('CAMERA'))) {
    signals.push({
      title: 'Camera',
      detail: 'May capture photos or video using the device camera.',
    });
  }
  if (perms.some((p) => p.includes('RECORD_AUDIO') || p.includes('MICROPHONE'))) {
    signals.push({
      title: 'Audio & Microphone',
      detail: 'May record audio via the device microphone.',
    });
  }
  if (
    perms.some(
      (p) =>
        p.includes('STORAGE') ||
        p.includes('READ_MEDIA') ||
        p.includes('MANAGE_EXTERNAL_STORAGE')
    )
  ) {
    signals.push({
      title: 'Files and Media',
      detail: 'May read or write files, photos, or media on device storage.',
    });
  }
  if (perms.some((p) => p.includes('CONTACTS') || p.includes('CALL_LOG') || p.includes('SMS'))) {
    signals.push({
      title: 'Contacts & Communications',
      detail: 'Declares access to contacts, phone, or messaging.',
    });
  }
  if (perms.some((p) => p.includes('INTERNET') || p.includes('NETWORK'))) {
    signals.push({
      title: 'Network Access',
      detail: 'Communicates over internet or local network connections.',
    });
  }
  return signals;
}

export const AppDetailView: React.FC<AppDetailViewProps> = ({
  app,
  allApps,
  user,
  libraryEntry,
  localInstalledVersionCode,
  onBack,
  onSelectApp,
  onSelectDeveloper,
  onRequestAuth,
  onGoPublishUpdate,
  onInstallApp,
  onToggleWishlist,
  onRemoveFromLibrary,
  onShareApp,
}) => {
  const { state: installState, installedVersionCode } = getAppInstallState(
    app,
    libraryEntry,
    localInstalledVersionCode
  );
  const [reviews, setReviews] = useState<AppReview[]>([]);
  const [installing, setInstalling] = useState(false);
  const [copiedPkg, setCopiedPkg] = useState(false);

  // Review form & filter state
  const [myRating, setMyRating] = useState(5);
  const [myComment, setMyComment] = useState('');
  const [submittingReview, setSubmittingReview] = useState(false);
  const [reviewError, setReviewError] = useState<string | null>(null);
  const [reviewSort, setReviewSort] = useState<ReviewSort>('helpful');
  const [reviewStarFilter, setReviewStarFilter] = useState<number | 'all'>('all');
  const [helpfulVotedIds, setHelpfulVotedIds] = useState<Record<string, boolean>>({});

  // Developer reply state
  const [replyTargetUid, setReplyTargetUid] = useState<string | null>(null);
  const [versions, setVersions] = useState<AppVersion[]>([]);
  const [replyDraft, setReplyDraft] = useState('');

  useEffect(() => {
    const versionsPath = `apps/${app.id}/versions`;
    const q = query(
      collection(db, 'apps', app.id, 'versions'),
      where('status', '==', 'published'),
      limit(15)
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
        setVersions(list);
      },
      (err) => {
        handleFirestoreError(err, OperationType.LIST, versionsPath);
      }
    );
    return unsub;
  }, [app.id]);

  useEffect(() => {
    const reviewsPath = `apps/${app.id}/reviews`;
    const q = query(
      collection(db, 'apps', app.id, 'reviews'),
      where('status', '==', 'visible'),
      limit(50)
    );
    const unsub = onSnapshot(
      q,
      (snap) => {
        const list = snap.docs
          .map((d) => ({
            ...(d.data() as Omit<AppReview, 'id'>),
            id: d.id,
          }))
          .sort((a, b) => (b.createdAt?.toMillis?.() ?? 0) - (a.createdAt?.toMillis?.() ?? 0));
        setReviews(list);
      },
      (err) => {
        handleFirestoreError(err, OperationType.LIST, reviewsPath);
      }
    );
    return unsub;
  }, [app.id]);

  const myExistingReview = user ? reviews.find((r) => r.userId === user.uid) : undefined;

  useEffect(() => {
    if (myExistingReview) {
      setMyRating(myExistingReview.rating);
      setMyComment(myExistingReview.comment);
    }
  }, [myExistingReview?.rating, myExistingReview?.comment]);

  const avgRating =
    app.ratingCount > 0 ? (app.ratingSum / app.ratingCount).toFixed(1) : 'New';

  const ratingCounts = [5, 4, 3, 2, 1].map((star) => ({
    star,
    count: reviews.filter((r) => r.rating === star).length,
  }));

  // Check which displayed reviews current user already voted helpful
  useEffect(() => {
    if (!user || reviews.length === 0) {
      setHelpfulVotedIds({});
      return;
    }
    let cancelled = false;
    void Promise.all(
      reviews.slice(0, 25).map(async (rev) => {
        try {
          const snap = await getDoc(
            doc(db, 'apps', app.id, 'reviews', rev.id, 'helpfulVotes', user.uid)
          );
          return [rev.id, snap.exists()] as const;
        } catch {
          return [rev.id, false] as const;
        }
      })
    ).then((pairs) => {
      if (cancelled) return;
      const map: Record<string, boolean> = {};
      for (const [id, voted] of pairs) map[id] = voted;
      setHelpfulVotedIds(map);
    });
    return () => {
      cancelled = true;
    };
  }, [app.id, user, reviews]);

  const displayedReviews = useMemo(() => {
    const filtered =
      reviewStarFilter === 'all'
        ? reviews
        : reviews.filter((r) => r.rating === reviewStarFilter);

    return [...filtered].sort((a, b) => {
      if (reviewSort === 'helpful') {
        return (b.helpfulCount || 0) - (a.helpfulCount || 0);
      }
      if (reviewSort === 'highest') return b.rating - a.rating;
      if (reviewSort === 'lowest') return a.rating - b.rating;
      return (b.createdAt?.toMillis?.() ?? 0) - (a.createdAt?.toMillis?.() ?? 0);
    });
  }, [reviews, reviewSort, reviewStarFilter]);

  const dataSafetySignals = useMemo(
    () => deriveDataSafetySignals(app.permissions),
    [app.permissions]
  );

  const moreByDeveloper = useMemo(
    () =>
      allApps
        .filter((a) => a.publisherId === app.publisherId && a.id !== app.id)
        .slice(0, 4),
    [allApps, app.publisherId, app.id]
  );

  const similarApps = useMemo(
    () =>
      allApps
        .filter((a) => a.category === app.category && a.id !== app.id)
        .slice(0, 4),
    [allApps, app.category, app.id]
  );

  const handleInstallClick = async () => {
    setInstalling(true);
    try {
      await onInstallApp(app);
    } finally {
      setInstalling(false);
    }
  };

  const handleCopyPackage = async () => {
    await navigator.clipboard.writeText(app.packageName).catch(() => {});
    setCopiedPkg(true);
    setTimeout(() => setCopiedPkg(false), 1600);
  };

  const handleMarkHelpful = async (rev: AppReview) => {
    if (!user) {
      onRequestAuth();
      return;
    }
    if (helpfulVotedIds[rev.id]) return;

    const batch = writeBatch(db);
    batch.set(doc(db, 'apps', app.id, 'reviews', rev.id, 'helpfulVotes', user.uid), {
      voterId: user.uid,
      createdAt: serverTimestamp(),
    });
    batch.update(doc(db, 'apps', app.id, 'reviews', rev.id), {
      helpfulCount: increment(1),
      updatedAt: serverTimestamp(),
    });

    try {
      await batch.commit();
      setHelpfulVotedIds((prev) => ({ ...prev, [rev.id]: true }));
    } catch (err) {
      handleFirestoreError(
        err,
        OperationType.WRITE,
        `apps/${app.id}/reviews/${rev.id}/helpfulVotes/${user.uid}`
      );
    }
  };

  const handleReviewSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user) {
      onRequestAuth();
      return;
    }
    const cleanComment = myComment.trim().slice(0, BLUEPRINT_LIMITS.COMMENT_MAX);
    if (!cleanComment) {
      setReviewError('Please write a short review comment.');
      return;
    }
    setReviewError(null);
    setSubmittingReview(true);

    const reviewRef = doc(db, 'apps', app.id, 'reviews', user.uid);
    const appRef = doc(db, 'apps', app.id);
    const authorName = (
      user.displayName ||
      (user.isAnonymous ? `Guest-${user.uid.slice(0, 6)}` : 'Reviewer')
    )
      .trim()
      .slice(0, BLUEPRINT_LIMITS.NAME_MAX);

    try {
      const batch = writeBatch(db);
      if (myExistingReview) {
        const ratingDelta = myRating - myExistingReview.rating;
        batch.update(reviewRef, {
          authorName,
          rating: myRating,
          comment: cleanComment,
          updatedAt: serverTimestamp(),
        });
        batch.update(appRef, {
          ratingSum: increment(ratingDelta),
          updatedAt: serverTimestamp(),
        });
      } else {
        batch.set(reviewRef, {
          appId: app.id,
          userId: user.uid,
          authorName,
          authorIsGuest: user.isAnonymous,
          rating: myRating,
          comment: cleanComment,
          developerReply: '',
          helpfulCount: 0,
          status: 'visible',
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
        batch.update(appRef, {
          ratingSum: increment(myRating),
          ratingCount: increment(1),
          updatedAt: serverTimestamp(),
        });
      }
      await batch.commit();
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, `apps/${app.id}/reviews/${user.uid}`);
    } finally {
      setSubmittingReview(false);
    }
  };

  const handleDeleteReview = async () => {
    if (!user || !myExistingReview) return;
    setSubmittingReview(true);
    try {
      const batch = writeBatch(db);
      batch.delete(doc(db, 'apps', app.id, 'reviews', user.uid));
      batch.update(doc(db, 'apps', app.id), {
        ratingSum: increment(-myExistingReview.rating),
        ratingCount: increment(-1),
        updatedAt: serverTimestamp(),
      });
      await batch.commit();
      setMyComment('');
      setMyRating(5);
    } catch (err) {
      handleFirestoreError(err, OperationType.DELETE, `apps/${app.id}/reviews/${user.uid}`);
    } finally {
      setSubmittingReview(false);
    }
  };

  const handleReplySubmit = async (reviewUserId: string) => {
    if (!user || user.uid !== app.publisherId) return;
    const cleanReply = replyDraft.trim().slice(0, BLUEPRINT_LIMITS.COMMENT_MAX);
    try {
      await updateDoc(doc(db, 'apps', app.id, 'reviews', reviewUserId), {
        developerReply: cleanReply,
        updatedAt: serverTimestamp(),
      });
      setReplyTargetUid(null);
      setReplyDraft('');
    } catch (err) {
      handleFirestoreError(
        err,
        OperationType.UPDATE,
        `apps/${app.id}/reviews/${reviewUserId}`
      );
    }
  };

  const isPublisher = user?.uid === app.publisherId;

  return (
    <div className="max-w-6xl mx-auto px-4 sm:px-6 py-8 space-y-8">
      <button
        type="button"
        onClick={onBack}
        className="inline-flex items-center gap-2 text-sm font-medium text-slate-600 hover:text-slate-900 transition-colors"
      >
        <ArrowLeft className="w-4 h-4" />
        Back to Store
      </button>

      {/* Play Store Header Module */}
      <section className="bg-white border border-slate-200 rounded-xl p-6 sm:p-8 space-y-6">
        <div className="flex flex-col md:flex-row md:items-start justify-between gap-6">
          <div className="flex items-start gap-5">
            <AppIcon src={app.iconDataUrl} name={app.name} sizeClass="w-20 h-20 sm:w-24 sm:h-24 rounded-2xl" />
            <div className="space-y-1.5 min-w-0">
              <h1 className="text-2xl sm:text-3xl font-bold text-slate-900 tracking-tight">
                {app.name}
              </h1>
              <div className="flex flex-wrap items-center gap-2 text-sm text-emerald-800 font-medium">
                <button
                  type="button"
                  onClick={() => onSelectDeveloper(app.publisherId, app.publisherName)}
                  className="hover:underline text-left cursor-pointer"
                >
                  {app.publisherName}
                </button>
                <span aria-hidden="true" className="text-slate-300">·</span>
                <span className="text-xs text-slate-500 font-normal">
                  {app.publisherIsGuest ? 'Community Publisher' : 'Verified Developer'}
                </span>
                <span aria-hidden="true" className="text-slate-300">·</span>
                <span className="text-slate-600 font-normal">{app.category}</span>
                <span aria-hidden="true" className="text-slate-300">·</span>
                <span className="text-slate-600 font-normal">{app.contentRating}</span>
              </div>
              <button
                type="button"
                onClick={handleCopyPackage}
                className="inline-flex items-center gap-1.5 text-xs font-mono text-slate-500 hover:text-slate-800 transition-colors"
              >
                <span>{app.packageName}</span>
                {copiedPkg ? (
                  <Check className="w-3.5 h-3.5 text-emerald-700" />
                ) : (
                  <Copy className="w-3.5 h-3.5" />
                )}
              </button>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-3 shrink-0">
            <button
              type="button"
              onClick={() => void onShareApp(app)}
              className="inline-flex items-center gap-2 px-3.5 py-2.5 text-sm font-medium rounded-lg border border-slate-200 bg-white text-slate-700 hover:bg-slate-50 transition-colors whitespace-nowrap"
            >
              <Share2 className="w-4 h-4" />
              Share
            </button>

            <button
              type="button"
              onClick={() => (user ? void onToggleWishlist(app) : onRequestAuth())}
              className={`inline-flex items-center gap-2 px-4 py-2.5 text-sm font-medium rounded-lg border transition-colors whitespace-nowrap ${
                libraryEntry?.wishlisted
                  ? 'border-emerald-700 bg-emerald-50 text-emerald-800'
                  : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
              }`}
            >
              <Bookmark className="w-4 h-4" />
              {libraryEntry?.wishlisted ? 'Wishlisted' : 'Add to Wishlist'}
            </button>

            {installState !== 'not_installed' && (
              <button
                type="button"
                onClick={() => void onRemoveFromLibrary(app)}
                className="inline-flex items-center gap-1.5 px-3.5 py-2.5 text-sm font-medium rounded-lg border border-slate-200 bg-white text-slate-600 hover:text-red-700 hover:border-red-200 transition-colors whitespace-nowrap"
              >
                Uninstall
              </button>
            )}

            {isPublisher && (
              <button
                type="button"
                onClick={onGoPublishUpdate}
                className="inline-flex items-center gap-2 px-4 py-2.5 text-sm font-medium rounded-lg border border-slate-200 bg-slate-50 text-slate-800 hover:bg-slate-100 transition-colors whitespace-nowrap"
              >
                <Upload className="w-4 h-4 text-emerald-700" />
                Release New APK
              </button>
            )}

            <button
              type="button"
              disabled={installing}
              onClick={handleInstallClick}
              className="inline-flex items-center gap-2 px-6 py-2.5 text-sm font-semibold text-white bg-emerald-700 hover:bg-emerald-800 disabled:opacity-60 rounded-lg transition-colors whitespace-nowrap"
            >
              {installState === 'update_available' ? (
                <RefreshCw className={`w-4 h-4 ${installing ? 'animate-spin' : ''}`} />
              ) : (
                <Download className="w-4 h-4" />
              )}
              {installing
                ? installState === 'update_available'
                  ? 'Updating APK...'
                  : 'Downloading APK...'
                : installState === 'update_available'
                  ? `Update (v${app.versionName})`
                  : installState === 'installed'
                    ? 'Reinstall APK'
                    : 'Install APK'}
            </button>
          </div>
        </div>

        {installState === 'update_available' && (
          <div className="p-4 bg-emerald-50 border border-emerald-200 rounded-lg flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="space-y-0.5">
              <p className="text-sm font-semibold text-emerald-900">
                New update available — v{app.versionName} (Build {app.versionCode})
              </p>
              <p className="text-xs text-emerald-800">
                Your installed build: {installedVersionCode} ·{' '}
                {app.whatsNew || 'Latest APK release ready to install.'}
              </p>
            </div>
            <button
              type="button"
              disabled={installing}
              onClick={handleInstallClick}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-emerald-700 hover:bg-emerald-800 rounded-lg transition-colors self-start sm:self-auto whitespace-nowrap"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${installing ? 'animate-spin' : ''}`} />
              Update Now
            </button>
          </div>
        )}

        {/* Metrics Strip */}
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-4 pt-6 border-t border-slate-200">
          <div>
            <p className="text-xs text-slate-500">Rating</p>
            <p className="text-lg font-bold text-slate-900 tabular-nums mt-0.5 flex items-center gap-1.5">
              <span>{avgRating}</span>
              <Star className="w-4 h-4 fill-emerald-700 text-emerald-700" />
              <span className="text-xs font-normal text-slate-500">
                ({app.ratingCount})
              </span>
            </p>
          </div>
          <div>
            <p className="text-xs text-slate-500">Downloads</p>
            <p className="text-lg font-bold text-slate-900 tabular-nums mt-0.5">
              {formatDownloads(app.downloads)}
            </p>
          </div>
          <div>
            <p className="text-xs text-slate-500">APK Size</p>
            <p className="text-lg font-bold text-slate-900 tabular-nums mt-0.5">
              {formatBytes(app.sizeBytes)}
            </p>
          </div>
          <div>
            <p className="text-xs text-slate-500">Requires Android</p>
            <p className="text-lg font-bold text-slate-900 mt-0.5">{app.minAndroidVersion}</p>
          </div>
        </div>
      </section>

      {/* Screenshots */}
      {app.screenshots && app.screenshots.length > 0 && (
        <section className="space-y-3">
          <h2 className="text-lg font-semibold text-slate-900">Screenshots</h2>
          <div className="flex gap-4 overflow-x-auto pb-2">
            {app.screenshots.map((shot, idx) => (
              <img
                key={idx}
                src={shot}
                alt={`${app.name} screenshot ${idx + 1}`}
                referrerPolicy="no-referrer"
                className="h-72 w-auto rounded-xl border border-slate-200 object-cover shrink-0 bg-white"
              />
            ))}
          </div>
        </section>
      )}

      {/* Main Content Split */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-8">
        {/* Left: About, What's New, Ratings & Reviews */}
        <div className="lg:col-span-8 space-y-8">
          <section className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
            <h2 className="text-lg font-semibold text-slate-900">About this app</h2>
            <p className="text-sm font-medium text-slate-800">{app.summary}</p>
            <p className="text-sm text-slate-600 leading-relaxed whitespace-pre-line">
              {app.description}
            </p>

            {app.whatsNew && (
              <div className="pt-4 border-t border-slate-200 space-y-1.5">
                <h3 className="text-sm font-semibold text-slate-900">What&apos;s New</h3>
                <p className="text-sm text-slate-600">{app.whatsNew}</p>
              </div>
            )}
          </section>

          {/* APKPure-style Version History & Direct APK Releases */}
          <section className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
            <div className="flex items-center justify-between gap-4">
              <div className="flex items-center gap-2 text-slate-900">
                <History className="w-5 h-5 text-emerald-700" />
                <h2 className="text-lg font-semibold">Version History</h2>
              </div>
              <span className="text-xs text-slate-500 tabular-nums">
                {versions.length > 0 ? versions.length : 1}{' '}
                {versions.length > 1 ? 'releases' : 'release'}
              </span>
            </div>

            <div className="divide-y divide-slate-200">
              {(versions.length > 0
                ? versions
                : [
                    {
                      id: `v${app.versionCode}`,
                      appId: app.id,
                      publisherId: app.publisherId,
                      versionName: app.versionName,
                      versionCode: app.versionCode,
                      minAndroidVersion: app.minAndroidVersion,
                      targetSdk: app.targetSdk,
                      sizeBytes: app.sizeBytes,
                      sha256: app.sha256,
                      apkFileId: app.apkFileId,
                      apkFileName: app.apkFileName,
                      whatsNew: app.whatsNew,
                      abis: app.abis,
                      status: 'published' as const,
                      createdAt: app.updatedAt,
                    },
                  ]
              ).map((ver) => {
                const isLatest = ver.versionCode === app.versionCode;
                const isOlderInstalled =
                  installState === 'update_available' && isLatest;
                return (
                  <div
                    key={ver.id}
                    className="py-3.5 first:pt-1 last:pb-1 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                  >
                    <div className="min-w-0 space-y-0.5">
                      <div className="flex flex-wrap items-center gap-2 text-sm">
                        <span className="font-semibold text-slate-900 font-mono tabular-nums">
                          v{ver.versionName}
                        </span>
                        <span className="text-xs text-slate-500 font-mono tabular-nums">
                          (Build {ver.versionCode})
                        </span>
                        {isLatest && (
                          <span className="text-xs font-semibold text-emerald-700">
                            · Latest
                          </span>
                        )}
                      </div>
                      <p className="text-xs text-slate-500 tabular-nums">
                        {formatBytes(ver.sizeBytes)} · {ver.minAndroidVersion} ·{' '}
                        {ver.createdAt?.toDate
                          ? ver.createdAt.toDate().toLocaleDateString()
                          : 'Live'}
                      </p>
                      {ver.whatsNew && (
                        <p className="text-xs text-slate-600 line-clamp-1">
                          {ver.whatsNew}
                        </p>
                      )}
                    </div>

                    {isLatest ? (
                      <button
                        type="button"
                        disabled={installing}
                        onClick={handleInstallClick}
                        className={`inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-lg transition-colors whitespace-nowrap shrink-0 self-start sm:self-auto ${
                          isOlderInstalled
                            ? 'bg-emerald-700 text-white hover:bg-emerald-800'
                            : 'bg-emerald-50 text-emerald-800 hover:bg-emerald-100'
                        }`}
                      >
                        {isOlderInstalled ? (
                          <>
                            <RefreshCw className="w-3.5 h-3.5" />
                            Update
                          </>
                        ) : (
                          <>
                            <Download className="w-3.5 h-3.5" />
                            Download APK
                          </>
                        )}
                      </button>
                    ) : (
                      <a
                        href={`/api/apks/${encodeURIComponent(ver.apkFileId)}/download?filename=${encodeURIComponent(ver.apkFileName)}`}
                        download={ver.apkFileName}
                        className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg transition-colors whitespace-nowrap shrink-0 self-start sm:self-auto"
                      >
                        <Download className="w-3.5 h-3.5" />
                        Download v{ver.versionName}
                      </a>
                    )}
                  </div>
                );
              })}
            </div>
          </section>

          {/* Ratings & Reviews */}
          <section className="bg-white border border-slate-200 rounded-xl p-6 space-y-6">
            <div className="flex items-center justify-between">
              <h2 className="text-lg font-semibold text-slate-900">Ratings and reviews</h2>
              <span className="text-xs text-slate-500 tabular-nums">
                {app.ratingCount} {app.ratingCount === 1 ? 'review' : 'reviews'}
              </span>
            </div>

            {/* Rating Histogram */}
            <div className="grid grid-cols-1 sm:grid-cols-12 gap-6 items-center pb-6 border-b border-slate-200">
              <div className="sm:col-span-4">
                <div className="text-4xl font-bold text-slate-900 tabular-nums">{avgRating}</div>
                <div className="flex items-center gap-1 mt-1.5">
                  {[1, 2, 3, 4, 5].map((s) => (
                    <Star
                      key={s}
                      className={`w-4 h-4 ${
                        app.ratingCount > 0 && s <= Math.round(app.ratingSum / app.ratingCount)
                          ? 'fill-emerald-700 text-emerald-700'
                          : 'text-slate-300'
                      }`}
                    />
                  ))}
                </div>
                <p className="text-xs text-slate-500 mt-1 tabular-nums">
                  {app.ratingCount} total ratings
                </p>
              </div>

              <div className="sm:col-span-8 space-y-1.5">
                {ratingCounts.map(({ star, count }) => {
                  const pct = reviews.length > 0 ? (count / reviews.length) * 100 : 0;
                  return (
                    <div key={star} className="flex items-center gap-3 text-xs">
                      <span className="w-3 text-slate-600 font-medium tabular-nums">{star}</span>
                      <div className="flex-1 h-2 bg-slate-100 rounded-full overflow-hidden">
                        <div
                          className="h-full bg-emerald-700 rounded-full transition-all"
                          style={{ width: `${pct}%` }}
                        />
                      </div>
                      <span className="w-8 text-right text-slate-500 tabular-nums">{count}</span>
                    </div>
                  );
                })}
              </div>
            </div>

            {/* Write / Edit Review */}
            <form onSubmit={handleReviewSubmit} className="space-y-3 pb-6 border-b border-slate-200">
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-semibold text-slate-900">
                  {myExistingReview ? 'Update your review' : 'Rate this app'}
                </h3>
                {myExistingReview && (
                  <button
                    type="button"
                    onClick={handleDeleteReview}
                    className="inline-flex items-center gap-1 text-xs text-red-700 hover:underline"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    Delete review
                  </button>
                )}
              </div>

              <div className="flex items-center gap-1.5">
                {[1, 2, 3, 4, 5].map((star) => (
                  <button
                    key={star}
                    type="button"
                    onClick={() => setMyRating(star)}
                    aria-label={`Rate ${star} stars`}
                    className="p-1 rounded hover:bg-slate-100 transition-colors"
                  >
                    <Star
                      className={`w-6 h-6 ${
                        star <= myRating
                          ? 'fill-emerald-700 text-emerald-700'
                          : 'text-slate-300'
                      }`}
                    />
                  </button>
                ))}
              </div>

              <textarea
                rows={3}
                maxLength={BLUEPRINT_LIMITS.COMMENT_MAX}
                value={myComment}
                onChange={(e) => setMyComment(e.target.value)}
                placeholder={
                  user
                    ? 'Share your real experience with this APK...'
                    : 'Sign in with Google or Guest to post a real-time review'
                }
                className="w-full px-3.5 py-2.5 text-sm bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-700 focus:bg-white"
              />

              {reviewError && <p className="text-xs text-red-700">{reviewError}</p>}

              <div className="flex justify-end">
                <button
                  type="submit"
                  disabled={submittingReview}
                  className="px-4 py-2 text-xs font-semibold text-white bg-emerald-700 hover:bg-emerald-800 disabled:opacity-60 rounded-lg transition-colors"
                >
                  {!user
                    ? 'Sign in to Review'
                    : submittingReview
                      ? 'Posting...'
                      : myExistingReview
                        ? 'Update Review'
                        : 'Post Review'}
                </button>
              </div>
            </form>

            {/* Review Filters & Sort */}
            {reviews.length > 0 && (
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="flex items-center gap-1.5 overflow-x-auto">
                  {(['all', 5, 4, 3, 2, 1] as const).map((starVal) => (
                    <button
                      key={starVal}
                      type="button"
                      onClick={() => setReviewStarFilter(starVal)}
                      className={`px-3 py-1.5 text-xs font-medium rounded-lg transition-colors whitespace-nowrap ${
                        reviewStarFilter === starVal
                          ? 'bg-emerald-700 text-white'
                          : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                      }`}
                    >
                      {starVal === 'all' ? 'All' : `${starVal} ★`}
                    </button>
                  ))}
                </div>

                <select
                  value={reviewSort}
                  onChange={(e) => setReviewSort(e.target.value as ReviewSort)}
                  className="px-3 py-1.5 text-xs font-medium bg-slate-50 border border-slate-200 rounded-lg self-start sm:self-auto"
                >
                  <option value="helpful">Most helpful</option>
                  <option value="newest">Newest</option>
                  <option value="highest">Highest rating</option>
                  <option value="lowest">Lowest rating</option>
                </select>
              </div>
            )}

            {/* Reviews List */}
            {displayedReviews.length === 0 ? (
              <p className="text-sm text-slate-500 py-4 text-center">
                {reviews.length === 0
                  ? `No reviews yet. Be the first to rate ${app.name}.`
                  : 'No reviews match this star rating filter.'}
              </p>
            ) : (
              <div className="space-y-5">
                {displayedReviews.map((rev) => (
                  <article key={rev.id} className="space-y-2 pb-5 border-b border-slate-100 last:border-b-0 last:pb-0">
                    <div className="flex items-center justify-between gap-3">
                      <div className="flex items-center gap-2 text-sm">
                        <span className="font-semibold text-slate-900">{rev.authorName}</span>
                        <span className="text-xs text-slate-500">
                          · {rev.authorIsGuest ? 'Guest' : 'Verified Account'}
                        </span>
                      </div>
                      <div className="flex items-center gap-0.5">
                        {[1, 2, 3, 4, 5].map((s) => (
                          <Star
                            key={s}
                            className={`w-3.5 h-3.5 ${
                              s <= rev.rating
                                ? 'fill-emerald-700 text-emerald-700'
                                : 'text-slate-300'
                            }`}
                          />
                        ))}
                      </div>
                    </div>

                    <p className="text-sm text-slate-700 leading-relaxed">{rev.comment}</p>

                    <div className="flex flex-wrap items-center gap-4 pt-1">
                      <button
                        type="button"
                        disabled={helpfulVotedIds[rev.id]}
                        onClick={() => void handleMarkHelpful(rev)}
                        className={`inline-flex items-center gap-1.5 text-xs transition-colors ${
                          helpfulVotedIds[rev.id]
                            ? 'text-emerald-800 font-semibold'
                            : 'text-slate-500 hover:text-slate-900'
                        }`}
                      >
                        <ThumbsUp className="w-3.5 h-3.5" />
                        <span>
                          Helpful ({rev.helpfulCount || 0})
                        </span>
                      </button>

                      {isPublisher && replyTargetUid !== rev.userId && (
                        <button
                          type="button"
                          onClick={() => {
                            setReplyTargetUid(rev.userId);
                            setReplyDraft(rev.developerReply || '');
                          }}
                          className="inline-flex items-center gap-1.5 text-xs font-medium text-emerald-800 hover:underline"
                        >
                          <MessageSquare className="w-3.5 h-3.5" />
                          {rev.developerReply ? 'Edit Developer Reply' : 'Reply as Developer'}
                        </button>
                      )}
                    </div>

                    {rev.developerReply && (
                      <div className="p-3.5 bg-slate-50 border border-slate-200 rounded-lg space-y-1">
                        <p className="text-xs font-semibold text-slate-900">
                          Response from {app.publisherName}
                        </p>
                        <p className="text-xs text-slate-600">{rev.developerReply}</p>
                      </div>
                    )}

                    {isPublisher && replyTargetUid === rev.userId && (
                      <div className="flex gap-2 mt-2">
                        <input
                          type="text"
                          value={replyDraft}
                          onChange={(e) => setReplyDraft(e.target.value)}
                          placeholder="Write official developer reply..."
                          className="flex-1 px-3 py-1.5 text-xs bg-slate-50 border border-slate-200 rounded-lg"
                        />
                        <button
                          type="button"
                          onClick={() => void handleReplySubmit(rev.userId)}
                          className="px-3 py-1.5 text-xs font-semibold text-white bg-emerald-700 rounded-lg"
                        >
                          Send
                        </button>
                        <button
                          type="button"
                          onClick={() => setReplyTargetUid(null)}
                          className="px-3 py-1.5 text-xs text-slate-600 bg-slate-100 rounded-lg"
                        >
                          Cancel
                        </button>
                      </div>
                    )}
                  </article>
                ))}
              </div>
            )}
          </section>

          {/* Data Safety Section (Derived from APK Manifest) */}
          <section className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
            <div className="flex items-center gap-2 text-slate-900">
              <ShieldAlert className="w-5 h-5 text-emerald-700" />
              <h2 className="text-lg font-semibold">Data safety</h2>
            </div>
            <p className="text-xs text-slate-600 leading-relaxed">
              Automatically analyzed from the uploaded APK&apos;s AndroidManifest permissions and SHA-256 package signature.
            </p>
            {dataSafetySignals.length === 0 ? (
              <p className="text-sm text-emerald-800 font-medium">
                No sensitive device permissions declared in this package.
              </p>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                {dataSafetySignals.map((sig) => (
                  <div
                    key={sig.title}
                    className="p-3.5 bg-slate-50 border border-slate-200/80 rounded-lg space-y-1"
                  >
                    <p className="text-xs font-semibold text-slate-900">{sig.title}</p>
                    <p className="text-xs text-slate-600">{sig.detail}</p>
                  </div>
                ))}
              </div>
            )}
          </section>
        </div>

        {/* Right: Technical Metadata & Permissions */}
        <aside className="lg:col-span-4 space-y-6">
          <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
            <div className="flex items-center gap-2 text-slate-900">
              <ShieldCheck className="w-5 h-5 text-emerald-700" />
              <h2 className="text-base font-semibold">APK Package Details</h2>
            </div>

            <dl className="space-y-3 text-xs">
              <div className="flex justify-between gap-4">
                <dt className="text-slate-500">Version</dt>
                <dd className="font-mono font-medium text-slate-900 tabular-nums">
                  {app.versionName} ({app.versionCode})
                </dd>
              </div>
              <div className="flex justify-between gap-4">
                <dt className="text-slate-500">Updated</dt>
                <dd className="font-medium text-slate-900 tabular-nums">
                  {app.updatedAt?.toDate ? app.updatedAt.toDate().toLocaleDateString() : 'Just now'}
                </dd>
              </div>
              <div className="flex justify-between gap-4">
                <dt className="text-slate-500">Target SDK</dt>
                <dd className="font-mono font-medium text-slate-900 tabular-nums">
                  API {app.targetSdk}
                </dd>
              </div>
              <div className="flex justify-between gap-4">
                <dt className="text-slate-500">ABIs</dt>
                <dd className="font-mono font-medium text-slate-900">
                  {app.abis.join(', ')}
                </dd>
              </div>
              <div className="pt-2 border-t border-slate-100">
                <dt className="text-slate-500 mb-1">SHA-256 Checksum</dt>
                <dd className="font-mono text-[11px] text-slate-700 break-all bg-slate-50 p-2 rounded border border-slate-200/80">
                  {app.sha256}
                </dd>
              </div>
            </dl>
          </div>

          <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
            <div className="flex items-center gap-2 text-slate-900">
              <Lock className="w-5 h-5 text-emerald-700" />
              <h2 className="text-base font-semibold">App Permissions</h2>
            </div>
            {app.permissions.length === 0 ? (
              <p className="text-xs text-slate-500">
                No special permissions declared in AndroidManifest.xml.
              </p>
            ) : (
              <ul className="space-y-2 text-xs text-slate-700 max-h-72 overflow-y-auto pr-1">
                {app.permissions.map((perm) => (
                  <li key={perm} className="font-mono text-[11px] py-1 border-b border-slate-100 last:border-b-0">
                    {perm}
                  </li>
                ))}
              </ul>
            )}
          </div>
        </aside>
      </div>

      {/* More by Developer & Similar Apps (Real Firestore data only) */}
      {(moreByDeveloper.length > 0 || similarApps.length > 0) && (
        <div className="space-y-8 pt-4 border-t border-slate-200">
          {moreByDeveloper.length > 0 && (
            <section className="space-y-4">
              <div className="flex items-center justify-between">
                <h2 className="text-lg font-bold text-slate-900">
                  More by {app.publisherName}
                </h2>
                <button
                  type="button"
                  onClick={() => onSelectDeveloper(app.publisherId, app.publisherName)}
                  className="text-xs font-semibold text-emerald-800 hover:underline"
                >
                  View all
                </button>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
                {moreByDeveloper.map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => onSelectApp(item.id)}
                    className="bg-white border border-slate-200 rounded-xl p-4 flex items-center gap-3.5 text-left hover:shadow-xs transition-all"
                  >
                    <AppIcon src={item.iconDataUrl} name={item.name} sizeClass="w-12 h-12 rounded-xl" />
                    <div className="min-w-0">
                      <p className="text-sm font-semibold text-slate-900 truncate">{item.name}</p>
                      <p className="text-xs text-slate-500 truncate mt-0.5">
                        {item.category} · {item.ratingCount > 0 ? `${(item.ratingSum / item.ratingCount).toFixed(1)} ★` : 'New'}
                      </p>
                    </div>
                  </button>
                ))}
              </div>
            </section>
          )}

          {similarApps.length > 0 && (
            <section className="space-y-4">
              <h2 className="text-lg font-bold text-slate-900">Similar {app.category} apps</h2>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
                {similarApps.map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => onSelectApp(item.id)}
                    className="bg-white border border-slate-200 rounded-xl p-4 flex items-center gap-3.5 text-left hover:shadow-xs transition-all"
                  >
                    <AppIcon src={item.iconDataUrl} name={item.name} sizeClass="w-12 h-12 rounded-xl" />
                    <div className="min-w-0">
                      <p className="text-sm font-semibold text-slate-900 truncate">{item.name}</p>
                      <p className="text-xs text-slate-500 truncate mt-0.5">
                        {item.publisherName} · {formatDownloads(item.downloads)} installs
                      </p>
                    </div>
                  </button>
                ))}
              </div>
            </section>
          )}
        </div>
      )}
    </div>
  );
};
