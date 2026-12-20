import React, { useState } from 'react';
import { User } from 'firebase/auth';
import { Download, RefreshCw } from 'lucide-react';
import {
  AppListing,
  formatBytes,
  getAppInstallState,
  UserLibraryEntry,
} from '../types/store';
import { AppIcon } from './AppIcon';

interface LibraryAndStudioViewProps {
  user: User | null;
  apps: AppListing[];
  libraryMap: Record<string, UserLibraryEntry>;
  localInstalledVersions: Record<string, number>;
  onSelectApp: (appId: string) => void;
  onBrowseApps: () => void;
  onInstallApp: (app: AppListing) => Promise<void>;
  onRemoveFromLibrary: (app: AppListing) => Promise<void>;
}

export const LibraryAndStudioView: React.FC<LibraryAndStudioViewProps> = ({
  user,
  apps,
  libraryMap,
  localInstalledVersions,
  onSelectApp,
  onBrowseApps,
  onInstallApp,
  onRemoveFromLibrary,
}) => {
  const [libFilter, setLibFilter] = useState<'all' | 'installed' | 'updates' | 'wishlist'>('all');
  const [updatingAll, setUpdatingAll] = useState(false);

  const libraryApps = apps.filter((a) => {
    const entry = libraryMap[a.id];
    const localVer = localInstalledVersions[a.id] ?? 0;
    return (entry && (entry.installed || entry.wishlisted)) || localVer > 0;
  });

  const pendingUpdateApps = libraryApps.filter((a) => {
    const { state } = getAppInstallState(a, libraryMap[a.id], localInstalledVersions[a.id]);
    return state === 'update_available';
  });
  const updatesCount = pendingUpdateApps.length;

  const filteredLibraryApps = libraryApps.filter((a) => {
    const entry = libraryMap[a.id];
    const { state } = getAppInstallState(a, entry, localInstalledVersions[a.id]);
    if (libFilter === 'installed') return state !== 'not_installed';
    if (libFilter === 'wishlist') return Boolean(entry?.wishlisted);
    if (libFilter === 'updates') return state === 'update_available';
    return true;
  });

  const handleUpdateAll = async () => {
    setUpdatingAll(true);
    try {
      for (const app of pendingUpdateApps) {
        await onInstallApp(app);
      }
    } finally {
      setUpdatingAll(false);
    }
  };

  return (
    <div className="max-w-6xl mx-auto px-4 sm:px-6 py-8 space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">My Apps &amp; Updates</h1>
          <p className="text-sm text-slate-600 mt-0.5">
            {user
              ? `Synced in real time for ${user.displayName || (user.isAnonymous ? 'Guest Session' : 'Your Account')}`
              : 'Tracking installed APKs, wishlist, and real-time updates on this device'}
          </p>
        </div>

        <button
          type="button"
          onClick={onBrowseApps}
          className="px-4 py-2 text-xs font-semibold text-slate-700 bg-white border border-slate-200 hover:bg-slate-50 rounded-lg transition-colors self-start"
        >
          Browse Storefront
        </button>
      </div>

      <div className="space-y-4">
        {updatesCount > 0 && (
          <div className="p-4 bg-emerald-50 border border-emerald-200 rounded-xl flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <p className="text-sm font-semibold text-emerald-900">
                {updatesCount} {updatesCount === 1 ? 'app update' : 'app updates'} available in real time
              </p>
              <p className="text-xs text-emerald-800">
                Publishers released newer APK builds for apps you installed.
              </p>
            </div>
            <button
              type="button"
              disabled={updatingAll}
              onClick={() => void handleUpdateAll()}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-emerald-700 hover:bg-emerald-800 disabled:opacity-60 rounded-lg transition-colors self-start sm:self-auto whitespace-nowrap"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${updatingAll ? 'animate-spin' : ''}`} />
              {updatingAll ? 'Updating...' : `Update All (${updatesCount})`}
            </button>
          </div>
        )}

        {libraryApps.length > 0 && (
          <div className="flex flex-wrap items-center gap-1.5">
            {(
              [
                ['all', `All (${libraryApps.length})`],
                ['installed', 'Installed'],
                ['updates', `Updates (${updatesCount})`],
                ['wishlist', 'Wishlist'],
              ] as const
            ).map(([key, label]) => (
              <button
                key={key}
                type="button"
                onClick={() => setLibFilter(key)}
                className={`px-3 py-1.5 text-xs font-medium rounded-lg transition-colors ${
                  libFilter === key
                    ? 'bg-emerald-700 text-white'
                    : 'bg-white border border-slate-200 text-slate-700 hover:bg-slate-100'
                }`}
              >
                {label}
              </button>
            ))}
          </div>
        )}

        {filteredLibraryApps.length === 0 ? (
          <div className="bg-white border border-slate-200 rounded-xl p-12 text-center space-y-4">
            <h2 className="text-base font-semibold text-slate-900">
              {libraryApps.length === 0
                ? 'No saved or installed apps yet'
                : 'No apps in this library filter'}
            </h2>
            <p className="text-sm text-slate-500 max-w-md mx-auto">
              Install an APK or bookmark an app in the store to receive automatic real-time update prompts here.
            </p>
            <button
              type="button"
              onClick={onBrowseApps}
              className="px-4 py-2 text-xs font-semibold text-white bg-emerald-700 hover:bg-emerald-800 rounded-lg transition-colors"
            >
              Discover Apps
            </button>
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
            {filteredLibraryApps.map((app) => {
              const entry = libraryMap[app.id];
              const { state, installedVersionCode } = getAppInstallState(
                app,
                entry,
                localInstalledVersions[app.id]
              );
              const hasUpdate = state === 'update_available';
              return (
                <div
                  key={app.id}
                  className="bg-white border border-slate-200 rounded-xl p-5 flex flex-col justify-between gap-4"
                >
                  <button
                    type="button"
                    onClick={() => onSelectApp(app.id)}
                    className="flex items-start gap-4 text-left"
                  >
                    <AppIcon src={app.iconDataUrl} name={app.name} />
                    <div className="min-w-0">
                      <h3 className="text-base font-semibold text-slate-900 truncate">
                        {app.name}
                      </h3>
                      <p className="text-xs text-slate-500 truncate mt-0.5">
                        {app.category} · v{app.versionName} · {formatBytes(app.sizeBytes)}
                      </p>
                      <p className="text-xs text-emerald-700 font-medium mt-1">
                        {hasUpdate
                          ? `Update available (Build ${installedVersionCode} → ${app.versionCode})`
                          : state === 'installed'
                            ? `Installed (Build ${installedVersionCode})`
                            : 'Wishlisted'}
                      </p>
                    </div>
                  </button>

                  <div className="flex items-center justify-between pt-3 border-t border-slate-100 gap-2">
                    <button
                      type="button"
                      onClick={() => void onRemoveFromLibrary(app)}
                      className="text-xs text-slate-500 hover:text-red-700 transition-colors"
                    >
                      Remove
                    </button>
                    <button
                      type="button"
                      onClick={() => void onInstallApp(app)}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-emerald-700 hover:bg-emerald-800 rounded-lg transition-colors"
                    >
                      {hasUpdate ? (
                        <RefreshCw className="w-3.5 h-3.5" />
                      ) : (
                        <Download className="w-3.5 h-3.5" />
                      )}
                      {hasUpdate ? 'Update' : state === 'installed' ? 'Reinstall' : 'Install'}
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
};
