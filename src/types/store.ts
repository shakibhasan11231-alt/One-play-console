import { Timestamp } from 'firebase/firestore';
import { AppCategory, ContentRating } from '../utils/apkParser';

export const BLUEPRINT_LIMITS = {
  ID_REGEX: /^[a-zA-Z0-9_\-]+$/,
  ID_MAX: 128,
  PACKAGE_REGEX: /^[a-zA-Z][a-zA-Z0-9_]*(\.[a-zA-Z0-9_]+)+$/,
  PACKAGE_MAX: 180,
  NAME_MAX: 80,
  SUMMARY_MAX: 160,
  DESCRIPTION_MAX: 4000,
  WHATS_NEW_MAX: 1000,
  VERSION_NAME_MAX: 40,
  MIN_ANDROID_MAX: 32,
  SHA256_REGEX: /^[a-f0-9]{64}$/,
  ICON_DATA_URL_MAX: 120000,
  SCREENSHOT_MAX_COUNT: 5,
  SCREENSHOT_DATA_URL_MAX: 150000,
  PERMISSIONS_MAX_COUNT: 40,
  PERMISSION_ITEM_MAX: 120,
  ABIS_MAX_COUNT: 6,
  ABI_ITEM_MAX: 32,
  APK_FILENAME_MAX: 160,
  COMMENT_MAX: 1000,
} as const;

export const APP_CATEGORIES: AppCategory[] = [
  'Games',
  'Productivity',
  'Social',
  'Tools',
  'Entertainment',
  'Education',
  'Finance',
  'Photography',
];

export const CONTENT_RATINGS: ContentRating[] = ['Everyone', 'Teen', '18+'];

export interface AppListing {
  id: string;
  packageName: string;
  name: string;
  summary: string;
  description: string;
  whatsNew: string;
  category: AppCategory;
  contentRating: ContentRating;
  versionName: string;
  versionCode: number;
  minSdk: number;
  targetSdk: number;
  minAndroidVersion: string;
  sizeBytes: number;
  sha256: string;
  iconDataUrl: string;
  screenshots: string[];
  permissions: string[];
  abis: string[];
  apkFileId: string;
  apkFileName: string;
  publisherId: string;
  publisherName: string;
  publisherIsGuest: boolean;
  status: 'published' | 'archived';
  downloads: number;
  ratingSum: number;
  ratingCount: number;
  createdAt: Timestamp | null;
  updatedAt: Timestamp | null;
}

export interface AppVersion {
  id: string;
  appId: string;
  publisherId: string;
  versionName: string;
  versionCode: number;
  minAndroidVersion: string;
  targetSdk: number;
  sizeBytes: number;
  sha256: string;
  apkFileId: string;
  apkFileName: string;
  whatsNew: string;
  abis: string[];
  status: 'published';
  createdAt: Timestamp | null;
}

export interface AppReview {
  id: string;
  appId: string;
  userId: string;
  authorName: string;
  authorIsGuest: boolean;
  rating: number;
  comment: string;
  developerReply: string;
  helpfulCount: number;
  status: 'visible';
  createdAt: Timestamp | null;
  updatedAt: Timestamp | null;
}

export interface UserLibraryEntry {
  appId: string;
  userId: string;
  wishlisted: boolean;
  installed: boolean;
  installedVersionCode: number;
  createdAt: Timestamp | null;
  updatedAt: Timestamp | null;
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function formatDownloads(count: number): string {
  if (count >= 1_000_000) return `${(count / 1_000_000).toFixed(1)}M`;
  if (count >= 1_000) return `${(count / 1_000).toFixed(1)}K`;
  return String(count);
}

export function sanitizeId(input: string): string {
  return input.replace(/[^a-zA-Z0-9_\-]/g, '_').slice(0, BLUEPRINT_LIMITS.ID_MAX);
}

export type InstallState = 'not_installed' | 'installed' | 'update_available';

export function getAppInstallState(
  app: AppListing,
  libraryEntry?: UserLibraryEntry,
  localInstalledVersionCode?: number
): { state: InstallState; installedVersionCode: number } {
  const firestoreInstalled = libraryEntry?.installed ?? false;
  const firestoreVer = firestoreInstalled ? libraryEntry!.installedVersionCode : 0;
  const localVer = localInstalledVersionCode ?? 0;
  const effectiveVer = Math.max(firestoreVer, localVer);

  if (effectiveVer <= 0) {
    return { state: 'not_installed', installedVersionCode: 0 };
  }
  if (effectiveVer < app.versionCode) {
    return { state: 'update_available', installedVersionCode: effectiveVer };
  }
  return { state: 'installed', installedVersionCode: effectiveVer };
}

