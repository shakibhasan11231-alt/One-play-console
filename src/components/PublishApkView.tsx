import React, { useRef, useState } from 'react';
import { User } from 'firebase/auth';
import {
  collection,
  doc,
  getDocs,
  limit,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
} from 'firebase/firestore';
import {
  ArrowLeft,
  CheckCircle2,
  Cpu,
  FileArchive,
  ImagePlus,
  Loader2,
  Shield,
  SlidersHorizontal,
  Trash2,
  Upload,
} from 'lucide-react';
import { db, handleFirestoreError, OperationType } from '../firebase';
import {
  APP_CATEGORIES,
  AppListing,
  BLUEPRINT_LIMITS,
  CONTENT_RATINGS,
  formatBytes,
  sanitizeId,
} from '../types/store';
import {
  AppCategory,
  ContentRating,
  parseApkFile,
  ParsedApkMetadata,
} from '../utils/apkParser';
import { compressScreenshotFromFile } from '../utils/imageUtils';
import { AppIcon } from './AppIcon';

interface PublishApkViewProps {
  user: User | null;
  studioDisplayName?: string;
  embeddedInConsole?: boolean;
  onRequestAuth: () => void;
  onBack: () => void;
  onPublished: (appId: string) => void;
}

export const PublishApkView: React.FC<PublishApkViewProps> = ({
  user,
  studioDisplayName,
  embeddedInConsole = false,
  onRequestAuth,
  onBack,
  onPublished,
}) => {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const screenshotInputRef = useRef<HTMLInputElement>(null);

  const [dragActive, setDragActive] = useState(false);
  const [parsing, setParsing] = useState(false);
  const [uploadingShots, setUploadingShots] = useState(false);
  const [publishing, setPublishing] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const [rawApkFile, setRawApkFile] = useState<File | null>(null);
  const [parsed, setParsed] = useState<ParsedApkMetadata | null>(null);
  const [existingOwnedApp, setExistingOwnedApp] = useState<AppListing | null>(null);
  const [showCustomize, setShowCustomize] = useState(true);

  // Editable fields (auto-populated immediately from APK)
  const [name, setName] = useState('');
  const [summary, setSummary] = useState('');
  const [description, setDescription] = useState('');
  const [whatsNew, setWhatsNew] = useState('Initial release published from APK.');
  const [category, setCategory] = useState<AppCategory>('Tools');
  const [contentRating, setContentRating] = useState<ContentRating>('Everyone');
  const [screenshots, setScreenshots] = useState<string[]>([]);

  const handleApkSelected = async (file: File) => {
    setErrorMsg(null);
    setParsing(true);
    setExistingOwnedApp(null);
    try {
      const meta = await parseApkFile(file);
      setRawApkFile(file);
      setParsed(meta);
      setName(meta.name);
      setSummary(meta.suggestedSummary);
      setDescription(meta.suggestedDescription);
      setCategory(meta.suggestedCategory);
      setContentRating(meta.suggestedContentRating);
      setWhatsNew(`v${meta.versionName} (Build ${meta.versionCode}) — Automated APK release.`);

      // Check if current publisher already published this package
      if (user) {
        const q = query(
          collection(db, 'apps'),
          where('publisherId', '==', user.uid),
          where('packageName', '==', meta.packageName),
          limit(1)
        );
        const snap = await getDocs(q);
        if (!snap.empty) {
          const existing = snap.docs[0].data() as AppListing;
          setExistingOwnedApp(existing);
          setName(existing.name);
          setSummary(existing.summary);
          setDescription(existing.description);
          setCategory(existing.category);
          setContentRating(existing.contentRating);
          setScreenshots(existing.screenshots || []);
          setWhatsNew(`Updated to v${meta.versionName} (Build ${meta.versionCode}).`);
        }
      }
    } catch (err: unknown) {
      setParsed(null);
      setRawApkFile(null);
      setErrorMsg(err instanceof Error ? err.message : 'Failed to extract APK metadata.');
    } finally {
      setParsing(false);
    }
  };

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    setDragActive(false);
    const file = e.dataTransfer.files?.[0];
    if (file) void handleApkSelected(file);
  };

  const handleAddScreenshots = async (files: FileList | null) => {
    if (!files || files.length === 0) return;
    setErrorMsg(null);
    setUploadingShots(true);
    const remaining = BLUEPRINT_LIMITS.SCREENSHOT_MAX_COUNT - screenshots.length;
    const selected = Array.from(files).slice(0, remaining);
    try {
      const encoded = await Promise.all(selected.map(compressScreenshotFromFile));
      setScreenshots((prev) =>
        [...prev, ...encoded].slice(0, BLUEPRINT_LIMITS.SCREENSHOT_MAX_COUNT)
      );
    } catch (err: unknown) {
      setErrorMsg(err instanceof Error ? err.message : 'Could not add screenshot.');
    } finally {
      setUploadingShots(false);
    }
  };

  const handlePublish = async () => {
    if (!user) {
      onRequestAuth();
      return;
    }
    if (!rawApkFile || !parsed) {
      setErrorMsg('Please drop an APK file first.');
      return;
    }

    setErrorMsg(null);
    setPublishing(true);

    try {
      // 1. Upload real APK binary to server storage
      const uploadRes = await fetch('/api/apks', {
        method: 'POST',
        headers: { 'Content-Type': 'application/octet-stream' },
        body: rawApkFile,
      });

      if (!uploadRes.ok) {
        const body = await uploadRes.json().catch(() => ({}));
        throw new Error(body.error || 'Failed to upload APK binary.');
      }

      const { apkFileId, sizeBytes, sha256 } = (await uploadRes.json()) as {
        apkFileId: string;
        sizeBytes: number;
        sha256: string;
      };

      const cleanName = (name.trim() || parsed.name).slice(0, BLUEPRINT_LIMITS.NAME_MAX);
      const cleanSummary = (summary.trim() || parsed.suggestedSummary).slice(
        0,
        BLUEPRINT_LIMITS.SUMMARY_MAX
      );
      const cleanDescription = (description.trim() || parsed.suggestedDescription).slice(
        0,
        BLUEPRINT_LIMITS.DESCRIPTION_MAX
      );
      const cleanWhatsNew = whatsNew.trim().slice(0, BLUEPRINT_LIMITS.WHATS_NEW_MAX);
      const publisherName = (
        studioDisplayName ||
        user.displayName ||
        (user.isAnonymous ? `Guest-${user.uid.slice(0, 6)}` : 'Developer')
      )
        .trim()
        .slice(0, BLUEPRINT_LIMITS.NAME_MAX);

      const safeScreenshots = screenshots
        .slice(0, BLUEPRINT_LIMITS.SCREENSHOT_MAX_COUNT)
        .filter((s) => s.length <= BLUEPRINT_LIMITS.SCREENSHOT_DATA_URL_MAX);

      const safePermissions = parsed.permissions
        .slice(0, BLUEPRINT_LIMITS.PERMISSIONS_MAX_COUNT)
        .map((p) => p.slice(0, BLUEPRINT_LIMITS.PERMISSION_ITEM_MAX));

      const safeAbis = parsed.abis
        .slice(0, BLUEPRINT_LIMITS.ABIS_MAX_COUNT)
        .map((a) => a.slice(0, BLUEPRINT_LIMITS.ABI_ITEM_MAX));

      if (existingOwnedApp) {
        const nextVersionCode = Math.max(
          parsed.versionCode,
          existingOwnedApp.versionCode + 1
        );
        const appPath = `apps/${existingOwnedApp.id}`;
        const versionId = sanitizeId(`v${nextVersionCode}`);
        try {
          await updateDoc(doc(db, 'apps', existingOwnedApp.id), {
            name: cleanName,
            summary: cleanSummary,
            description: cleanDescription,
            whatsNew: cleanWhatsNew,
            category,
            contentRating,
            versionName: parsed.versionName,
            versionCode: nextVersionCode,
            minSdk: parsed.minSdk,
            targetSdk: parsed.targetSdk,
            minAndroidVersion: parsed.minAndroidVersion,
            sizeBytes,
            sha256,
            iconDataUrl: parsed.iconDataUrl,
            screenshots: safeScreenshots,
            permissions: safePermissions,
            abis: safeAbis,
            apkFileId,
            apkFileName: parsed.apkFileName,
            status: 'published',
            updatedAt: serverTimestamp(),
          });
          await setDoc(doc(db, 'apps', existingOwnedApp.id, 'versions', versionId), {
            appId: existingOwnedApp.id,
            publisherId: user.uid,
            versionName: parsed.versionName,
            versionCode: nextVersionCode,
            minAndroidVersion: parsed.minAndroidVersion,
            targetSdk: parsed.targetSdk,
            sizeBytes,
            sha256,
            apkFileId,
            apkFileName: parsed.apkFileName,
            whatsNew: cleanWhatsNew,
            abis: safeAbis,
            status: 'published',
            createdAt: serverTimestamp(),
          });
          onPublished(existingOwnedApp.id);
        } catch (err) {
          handleFirestoreError(err, OperationType.UPDATE, appPath);
        }
      } else {
        const appId = sanitizeId(
          `${parsed.packageName.replace(/\./g, '_')}_${Date.now().toString(36)}`
        );
        const appPath = `apps/${appId}`;
        const versionId = sanitizeId(`v${parsed.versionCode}`);
        try {
          await setDoc(doc(db, 'apps', appId), {
            id: appId,
            packageName: parsed.packageName,
            name: cleanName,
            summary: cleanSummary,
            description: cleanDescription,
            whatsNew: cleanWhatsNew,
            category,
            contentRating,
            versionName: parsed.versionName,
            versionCode: parsed.versionCode,
            minSdk: parsed.minSdk,
            targetSdk: parsed.targetSdk,
            minAndroidVersion: parsed.minAndroidVersion,
            sizeBytes,
            sha256,
            iconDataUrl: parsed.iconDataUrl,
            screenshots: safeScreenshots,
            permissions: safePermissions,
            abis: safeAbis,
            apkFileId,
            apkFileName: parsed.apkFileName,
            publisherId: user.uid,
            publisherName,
            publisherIsGuest: user.isAnonymous,
            status: 'published',
            downloads: 0,
            ratingSum: 0,
            ratingCount: 0,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
          await setDoc(doc(db, 'apps', appId, 'versions', versionId), {
            appId,
            publisherId: user.uid,
            versionName: parsed.versionName,
            versionCode: parsed.versionCode,
            minAndroidVersion: parsed.minAndroidVersion,
            targetSdk: parsed.targetSdk,
            sizeBytes,
            sha256,
            apkFileId,
            apkFileName: parsed.apkFileName,
            whatsNew: cleanWhatsNew,
            abis: safeAbis,
            status: 'published',
            createdAt: serverTimestamp(),
          });
          onPublished(appId);
        } catch (err) {
          handleFirestoreError(err, OperationType.CREATE, appPath);
        }
      }
    } catch (err: unknown) {
      setErrorMsg(err instanceof Error ? err.message : 'Publishing failed.');
    } finally {
      setPublishing(false);
    }
  };

  return (
    <div className={embeddedInConsole ? 'p-6 sm:p-8 space-y-6' : 'max-w-5xl mx-auto px-4 sm:px-6 py-8 space-y-8'}>
      <div className="flex items-center justify-between gap-4">
        <button
          type="button"
          onClick={onBack}
          className="inline-flex items-center gap-2 text-sm font-medium text-slate-600 hover:text-slate-900 transition-colors"
        >
          <ArrowLeft className="w-4 h-4" />
          {embeddedInConsole ? 'Back to My Apps' : 'Back to Store'}
        </button>
      </div>

      <section className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-stretch bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="lg:col-span-7 p-6 sm:p-8 flex flex-col justify-center space-y-3">
          <p className="text-xs font-medium text-emerald-800 tracking-wide">
            One-Step APK Publishing
          </p>
          <h1 className="text-2xl sm:text-3xl font-bold text-slate-900 tracking-tight">
            Drop an APK file. We capture everything automatically.
          </h1>
          <p className="text-sm sm:text-base text-slate-600 leading-relaxed max-w-xl">
            OpenPlay inspects your AndroidManifest, resource table, app icon, permissions, SDK targets, and SHA-256 checksum directly from the package so you can publish in seconds.
          </p>
        </div>
        <div className="lg:col-span-5 relative min-h-[200px]">
          <img
            src="/src/assets/images/publisher_studio_banner_1797774748688.jpg"
            alt="Android APK packaging studio"
            referrerPolicy="no-referrer"
            className="w-full h-full object-cover"
          />
        </div>
      </section>

      {!user && (
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 p-5 bg-white border border-slate-200 rounded-xl">
          <div>
            <h2 className="text-sm font-semibold text-slate-900">Sign in required to publish</h2>
            <p className="text-xs text-slate-600 mt-0.5">
              Sign in with Google or continue as a Guest to publish apps under your real session.
            </p>
          </div>
          <button
            type="button"
            onClick={onRequestAuth}
            className="px-4 py-2 text-sm font-semibold text-white bg-emerald-700 hover:bg-emerald-800 rounded-lg transition-colors whitespace-nowrap shrink-0"
          >
            Sign in / Guest Login
          </button>
        </div>
      )}

      {/* APK Drop Zone */}
      <div
        onDragOver={(e) => {
          e.preventDefault();
          setDragActive(true);
        }}
        onDragLeave={() => setDragActive(false)}
        onDrop={handleDrop}
        onClick={() => fileInputRef.current?.click()}
        role="button"
        tabIndex={0}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') fileInputRef.current?.click();
        }}
        className={`border-2 border-dashed rounded-xl p-8 sm:p-10 text-center cursor-pointer transition-colors ${
          dragActive
            ? 'border-emerald-700 bg-emerald-50/60'
            : 'border-slate-300 bg-white hover:border-emerald-600 hover:bg-slate-50/60'
        }`}
      >
        <input
          ref={fileInputRef}
          type="file"
          accept=".apk,application/vnd.android.package-archive"
          className="hidden"
          onChange={(e) => {
            const file = e.target.files?.[0];
            if (file) void handleApkSelected(file);
          }}
        />
        <div className="mx-auto w-12 h-12 rounded-xl bg-emerald-50 text-emerald-700 flex items-center justify-center mb-4">
          {parsing ? <Loader2 className="w-6 h-6 animate-spin" /> : <Upload className="w-6 h-6" />}
        </div>
        <h2 className="text-base font-semibold text-slate-900">
          {parsing
            ? 'Inspecting AndroidManifest.xml and resources.arsc...'
            : parsed
              ? `Loaded: ${parsed.apkFileName} (${formatBytes(parsed.sizeBytes)})`
              : 'Drop your .apk file here, or click to select'}
        </h2>
        <p className="text-xs text-slate-500 mt-1.5">
          Supports signed or debug Android APK packages up to 150 MB.
        </p>
      </div>

      {errorMsg && (
        <div className="p-4 bg-red-50 border border-red-200 rounded-xl text-sm text-red-800">
          {errorMsg}
        </div>
      )}

      {/* Auto-Extracted Preview & 1-Click Publish */}
      {parsed && (
        <div className="bg-white border border-slate-200 rounded-xl p-6 sm:p-8 space-y-6">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-6 border-b border-slate-200">
            <div className="flex items-center gap-4 min-w-0">
              <AppIcon src={parsed.iconDataUrl} name={name} sizeClass="w-16 h-16 rounded-2xl" />
              <div className="min-w-0">
                <div className="flex items-center gap-2 text-xs text-emerald-700 font-medium mb-1">
                  <CheckCircle2 className="w-4 h-4 shrink-0" />
                  <span>
                    {existingOwnedApp
                      ? 'Existing package detected — publishing new release update'
                      : 'Metadata auto-captured from APK'}
                  </span>
                </div>
                <h2 className="text-xl font-bold text-slate-900 truncate">{name}</h2>
                <p className="text-xs font-mono text-slate-500 truncate">{parsed.packageName}</p>
              </div>
            </div>

            <div className="flex items-center gap-3 shrink-0">
              <button
                type="button"
                onClick={() => setShowCustomize((v) => !v)}
                className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg transition-colors whitespace-nowrap"
              >
                <SlidersHorizontal className="w-3.5 h-3.5" />
                {showCustomize ? 'Hide Details' : 'Customize Listing'}
              </button>
              <button
                type="button"
                disabled={publishing}
                onClick={handlePublish}
                className="inline-flex items-center gap-2 px-5 py-2.5 text-sm font-semibold text-white bg-emerald-700 hover:bg-emerald-800 disabled:opacity-60 rounded-lg transition-colors whitespace-nowrap"
              >
                {publishing ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" />
                    Publishing...
                  </>
                ) : existingOwnedApp ? (
                  'Publish Update'
                ) : (
                  'Publish App Now'
                )}
              </button>
            </div>
          </div>

          {/* Captured APK Specs Grid */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
            <div className="p-3.5 bg-slate-50 rounded-lg border border-slate-200/80">
              <p className="text-xs text-slate-500">Version</p>
              <p className="text-sm font-semibold text-slate-900 font-mono tabular-nums mt-0.5">
                {parsed.versionName} ({parsed.versionCode})
              </p>
            </div>
            <div className="p-3.5 bg-slate-50 rounded-lg border border-slate-200/80">
              <p className="text-xs text-slate-500">Package Size</p>
              <p className="text-sm font-semibold text-slate-900 tabular-nums mt-0.5">
                {formatBytes(parsed.sizeBytes)}
              </p>
            </div>
            <div className="p-3.5 bg-slate-50 rounded-lg border border-slate-200/80">
              <p className="text-xs text-slate-500">Compatibility</p>
              <p className="text-sm font-semibold text-slate-900 mt-0.5">
                {parsed.minAndroidVersion}
              </p>
            </div>
            <div className="p-3.5 bg-slate-50 rounded-lg border border-slate-200/80">
              <p className="text-xs text-slate-500">Category</p>
              <p className="text-sm font-semibold text-slate-900 mt-0.5">{category}</p>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-4 text-xs text-slate-600">
            <div className="flex items-start gap-2.5 p-3.5 bg-slate-50 rounded-lg border border-slate-200/80">
              <Shield className="w-4 h-4 text-emerald-700 shrink-0 mt-0.5" />
              <div className="min-w-0">
                <p className="font-semibold text-slate-900">SHA-256 Digest</p>
                <p className="font-mono text-[11px] text-slate-500 break-all mt-0.5">
                  {parsed.sha256}
                </p>
              </div>
            </div>
            <div className="flex items-start gap-2.5 p-3.5 bg-slate-50 rounded-lg border border-slate-200/80">
              <Cpu className="w-4 h-4 text-emerald-700 shrink-0 mt-0.5" />
              <div>
                <p className="font-semibold text-slate-900">Target SDK & ABIs</p>
                <p className="mt-0.5">
                  API {parsed.targetSdk} · {parsed.abis.join(', ')}
                </p>
              </div>
            </div>
            <div className="flex items-start gap-2.5 p-3.5 bg-slate-50 rounded-lg border border-slate-200/80">
              <FileArchive className="w-4 h-4 text-emerald-700 shrink-0 mt-0.5" />
              <div>
                <p className="font-semibold text-slate-900">Permissions Detected</p>
                <p className="mt-0.5 tabular-nums">
                  {parsed.permissions.length === 0
                    ? 'None required'
                    : `${parsed.permissions.length} manifest permissions`}
                </p>
              </div>
            </div>
          </div>

          {/* Optional Store Listing, Distribution & Mobile Gallery Screenshots */}
          {showCustomize && (
            <div className="pt-5 border-t border-slate-200 space-y-5">
              <div>
                <h3 className="text-sm font-semibold text-slate-900">
                  Optional Store Listing &amp; Distribution Details
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  Pre-filled from your APK manifest. Edit anytime before or after publishing.
                </p>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1.5">
                    App Name (Optional edit)
                  </label>
                  <input
                    type="text"
                    maxLength={BLUEPRINT_LIMITS.NAME_MAX}
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    className="w-full px-3 py-2 text-sm bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-700 focus:bg-white"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1.5">
                    Distribution Category
                  </label>
                  <select
                    value={category}
                    onChange={(e) => setCategory(e.target.value as AppCategory)}
                    className="w-full px-3 py-2 text-sm bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-700 focus:bg-white"
                  >
                    {APP_CATEGORIES.map((cat) => (
                      <option key={cat} value={cat}>
                        {cat}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1.5">
                    Content Rating
                  </label>
                  <select
                    value={contentRating}
                    onChange={(e) => setContentRating(e.target.value as ContentRating)}
                    className="w-full px-3 py-2 text-sm bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-700 focus:bg-white"
                  >
                    {CONTENT_RATINGS.map((cr) => (
                      <option key={cr} value={cr}>
                        {cr}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div>
                <div className="flex items-center justify-between mb-1.5">
                  <label className="text-xs font-medium text-slate-700">
                    Short Description (Optional)
                  </label>
                  <span className="text-[11px] text-slate-400 tabular-nums">
                    {summary.length}/{BLUEPRINT_LIMITS.SUMMARY_MAX}
                  </span>
                </div>
                <input
                  type="text"
                  maxLength={BLUEPRINT_LIMITS.SUMMARY_MAX}
                  value={summary}
                  onChange={(e) => setSummary(e.target.value)}
                  placeholder="One-line summary shown on OpenPlay store cards..."
                  className="w-full px-3 py-2 text-sm bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-700 focus:bg-white"
                />
              </div>

              <div>
                <div className="flex items-center justify-between mb-1.5">
                  <label className="text-xs font-medium text-slate-700">
                    Full App Description (Optional)
                  </label>
                  <span className="text-[11px] text-slate-400 tabular-nums">
                    {description.length}/{BLUEPRINT_LIMITS.DESCRIPTION_MAX}
                  </span>
                </div>
                <textarea
                  rows={4}
                  maxLength={BLUEPRINT_LIMITS.DESCRIPTION_MAX}
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  placeholder="Describe your app's key features, usage instructions, and highlights..."
                  className="w-full px-3 py-2 text-sm bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-700 focus:bg-white"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1.5">
                  What&apos;s New / Release Notes (Optional)
                </label>
                <input
                  type="text"
                  maxLength={BLUEPRINT_LIMITS.WHATS_NEW_MAX}
                  value={whatsNew}
                  onChange={(e) => setWhatsNew(e.target.value)}
                  className="w-full px-3 py-2 text-sm bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-700 focus:bg-white"
                />
              </div>

              <div className="space-y-3">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                  <div>
                    <label className="text-xs font-medium text-slate-700 block">
                      App Screenshots from Mobile Gallery or Files (Optional · {screenshots.length}/{BLUEPRINT_LIMITS.SCREENSHOT_MAX_COUNT})
                    </label>
                    <p className="text-[11px] text-slate-500">
                      Select photos directly from your phone gallery. Compressed automatically in real time.
                    </p>
                  </div>
                  {screenshots.length < BLUEPRINT_LIMITS.SCREENSHOT_MAX_COUNT && (
                    <button
                      type="button"
                      disabled={uploadingShots}
                      onClick={() => screenshotInputRef.current?.click()}
                      className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-emerald-800 bg-emerald-50 hover:bg-emerald-100 rounded-lg transition-colors self-start sm:self-auto whitespace-nowrap"
                    >
                      {uploadingShots ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <ImagePlus className="w-3.5 h-3.5" />
                      )}
                      {uploadingShots ? 'Processing Photos...' : 'Upload from Gallery'}
                    </button>
                  )}
                </div>
                <input
                  ref={screenshotInputRef}
                  type="file"
                  accept="image/*"
                  multiple
                  className="hidden"
                  onChange={(e) => {
                    void handleAddScreenshots(e.target.files);
                    e.target.value = '';
                  }}
                />
                {screenshots.length > 0 && (
                  <div className="flex flex-wrap gap-3">
                    {screenshots.map((shot, idx) => (
                      <div key={idx} className="relative group w-28 h-44 rounded-lg overflow-hidden border border-slate-200 bg-slate-100">
                        <img
                          src={shot}
                          alt={`Screenshot ${idx + 1}`}
                          referrerPolicy="no-referrer"
                          className="w-full h-full object-cover"
                        />
                        <button
                          type="button"
                          onClick={() =>
                            setScreenshots((prev) => prev.filter((_, i) => i !== idx))
                          }
                          aria-label="Remove screenshot"
                          className="absolute top-1.5 right-1.5 p-1.5 bg-slate-900/80 text-white rounded-md opacity-100 sm:opacity-0 sm:group-hover:opacity-100 transition-opacity"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              <div className="pt-4 border-t border-slate-200 flex items-center justify-end">
                <button
                  type="button"
                  disabled={publishing}
                  onClick={handlePublish}
                  className="inline-flex items-center gap-2 px-5 py-2.5 text-sm font-semibold text-white bg-emerald-700 hover:bg-emerald-800 disabled:opacity-60 rounded-lg transition-colors whitespace-nowrap"
                >
                  {publishing ? (
                    <>
                      <Loader2 className="w-4 h-4 animate-spin" />
                      Publishing...
                    </>
                  ) : existingOwnedApp ? (
                    'Publish Update'
                  ) : (
                    'Publish App Now'
                  )}
                </button>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
};
