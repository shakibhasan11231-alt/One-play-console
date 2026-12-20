import JSZip from 'jszip';

export type AppCategory =
  | 'Games'
  | 'Productivity'
  | 'Social'
  | 'Tools'
  | 'Entertainment'
  | 'Education'
  | 'Finance'
  | 'Photography';

export type ContentRating = 'Everyone' | 'Teen' | '18+';

export interface ParsedApkMetadata {
  packageName: string;
  name: string;
  versionName: string;
  versionCode: number;
  minSdk: number;
  targetSdk: number;
  minAndroidVersion: string;
  sizeBytes: number;
  sha256: string;
  iconDataUrl: string;
  permissions: string[];
  abis: string[];
  suggestedCategory: AppCategory;
  suggestedContentRating: ContentRating;
  suggestedSummary: string;
  suggestedDescription: string;
  apkFileName: string;
}

const SDK_VERSION_MAP: Record<number, string> = {
  16: 'Android 4.1+',
  19: 'Android 4.4+',
  21: 'Android 5.0+',
  22: 'Android 5.1+',
  23: 'Android 6.0+',
  24: 'Android 7.0+',
  25: 'Android 7.1+',
  26: 'Android 8.0+',
  27: 'Android 8.1+',
  28: 'Android 9.0+',
  29: 'Android 10+',
  30: 'Android 11+',
  31: 'Android 12+',
  32: 'Android 12L+',
  33: 'Android 13+',
  34: 'Android 14+',
  35: 'Android 15+',
  36: 'Android 16+',
};

export function sdkToAndroidVersion(sdk: number): string {
  if (SDK_VERSION_MAP[sdk]) return SDK_VERSION_MAP[sdk];
  if (sdk < 21) return `Android 4.x (API ${sdk})`;
  return `API ${sdk}+`;
}

function readUInt16LE(view: DataView, offset: number): number {
  return view.getUint16(offset, true);
}

function readUInt32LE(view: DataView, offset: number): number {
  return view.getUint32(offset, true);
}

function readInt32LE(view: DataView, offset: number): number {
  return view.getInt32(offset, true);
}

function parseStringPool(view: DataView, chunkStart: number): string[] {
  const headerSize = readUInt16LE(view, chunkStart + 2);
  const stringCount = readUInt32LE(view, chunkStart + 8);
  const flags = readUInt32LE(view, chunkStart + 16);
  const stringsStart = readUInt32LE(view, chunkStart + 20);
  const isUtf8 = (flags & 0x00000100) !== 0;

  const offsetsBase = chunkStart + headerSize;
  const poolBase = chunkStart + stringsStart;
  const strings: string[] = [];
  const utf8Decoder = new TextDecoder('utf-8');
  const utf16Decoder = new TextDecoder('utf-16le');

  for (let i = 0; i < stringCount; i++) {
    const strOffset = readUInt32LE(view, offsetsBase + i * 4);
    let pos = poolBase + strOffset;

    if (pos >= view.byteLength) {
      strings.push('');
      continue;
    }

    if (isUtf8) {
      // UTF-16 char count (1 or 2 bytes)
      const c1 = view.getUint8(pos++);
      if ((c1 & 0x80) !== 0) pos++;
      // UTF-8 byte length (1 or 2 bytes)
      let byteLen = view.getUint8(pos++);
      if ((byteLen & 0x80) !== 0) {
        const b2 = view.getUint8(pos++);
        byteLen = ((byteLen & 0x7f) << 8) | b2;
      }
      const end = Math.min(pos + byteLen, view.byteLength);
      const bytes = new Uint8Array(view.buffer, view.byteOffset + pos, Math.max(0, end - pos));
      strings.push(utf8Decoder.decode(bytes));
    } else {
      let charLen = readUInt16LE(view, pos);
      pos += 2;
      if ((charLen & 0x8000) !== 0) {
        const low = readUInt16LE(view, pos);
        pos += 2;
        charLen = ((charLen & 0x7fff) << 16) | low;
      }
      const byteLen = charLen * 2;
      const end = Math.min(pos + byteLen, view.byteLength);
      const bytes = new Uint8Array(view.buffer, view.byteOffset + pos, Math.max(0, end - pos));
      strings.push(utf16Decoder.decode(bytes));
    }
  }

  return strings;
}

interface ManifestData {
  packageName: string;
  versionName: string;
  versionCode: number;
  minSdk: number;
  targetSdk: number;
  appLabel: string | null;
  appLabelResId: number | null;
  appIconPath: string | null;
  appIconResId: number | null;
  permissions: string[];
}

function parseBinaryManifest(buffer: ArrayBuffer): ManifestData {
  const view = new DataView(buffer);
  const result: ManifestData = {
    packageName: '',
    versionName: '1.0.0',
    versionCode: 1,
    minSdk: 21,
    targetSdk: 34,
    appLabel: null,
    appLabelResId: null,
    appIconPath: null,
    appIconResId: null,
    permissions: [],
  };

  if (view.byteLength < 8) return result;
  const fileType = readUInt16LE(view, 0);
  if (fileType !== 0x0003) return result;

  const fileSize = readUInt32LE(view, 4);
  let offset = readUInt16LE(view, 2);
  let strings: string[] = [];

  while (offset + 8 <= Math.min(fileSize, view.byteLength)) {
    const chunkType = readUInt16LE(view, offset);
    const chunkSize = readUInt32LE(view, offset + 4);
    if (chunkSize < 8 || offset + chunkSize > view.byteLength) break;

    if (chunkType === 0x0001) {
      strings = parseStringPool(view, offset);
    } else if (chunkType === 0x0102) {
      // XML Start Element
      const nameIdx = readInt32LE(view, offset + 20);
      const tagName = strings[nameIdx] || '';
      const attrStartOffset = offset + 16 + readUInt16LE(view, offset + 24);
      const attrSize = readUInt16LE(view, offset + 26) || 20;
      const attrCount = readUInt16LE(view, offset + 28);

      for (let i = 0; i < attrCount; i++) {
        const attrPos = attrStartOffset + i * attrSize;
        if (attrPos + 20 > offset + chunkSize) break;
        const attrNameIdx = readInt32LE(view, attrPos + 4);
        const rawValIdx = readInt32LE(view, attrPos + 8);
        const valType = view.getUint8(attrPos + 15);
        const valData = readInt32LE(view, attrPos + 16);
        const valUint = readUInt32LE(view, attrPos + 16);

        const attrName = strings[attrNameIdx] || '';
        const strVal =
          valType === 0x03
            ? strings[valUint] ?? ''
            : rawValIdx >= 0 && rawValIdx < strings.length
              ? strings[rawValIdx]
              : '';

        if (tagName === 'manifest') {
          if (attrName === 'package' && strVal) {
            result.packageName = strVal;
          } else if (attrName === 'versionName' && strVal) {
            result.versionName = strVal;
          } else if (attrName === 'versionCode' && (valType === 0x10 || valType === 0x11)) {
            if (valData > 0) result.versionCode = valData;
          }
        } else if (tagName === 'uses-sdk') {
          if (attrName === 'minSdkVersion' && (valType === 0x10 || valType === 0x11)) {
            if (valData > 0 && valData < 100) result.minSdk = valData;
          } else if (attrName === 'targetSdkVersion' && (valType === 0x10 || valType === 0x11)) {
            if (valData > 0 && valData < 100) result.targetSdk = valData;
          }
        } else if (tagName === 'uses-permission' || tagName === 'uses-permission-sdk-23') {
          if (attrName === 'name' && strVal) {
            const perm = strVal.replace(/^android\.permission\./, '');
            if (perm && !result.permissions.includes(perm)) {
              result.permissions.push(perm);
            }
          }
        } else if (tagName === 'application') {
          if (attrName === 'label') {
            if (valType === 0x03 && strVal) {
              result.appLabel = strVal;
            } else if (valType === 0x01 && valUint !== 0) {
              result.appLabelResId = valUint;
            }
          } else if (attrName === 'icon') {
            if (valType === 0x03 && strVal) {
              result.appIconPath = strVal;
            } else if (valType === 0x01 && valUint !== 0) {
              result.appIconResId = valUint;
            }
          }
        }
      }
    }

    offset += chunkSize;
  }

  return result;
}

function parseResourcesArsc(
  buffer: ArrayBuffer,
  targetIds: Set<number>
): Map<number, string[]> {
  const resolved = new Map<number, string[]>();
  if (targetIds.size === 0 || buffer.byteLength < 12) return resolved;

  const view = new DataView(buffer);
  const tableType = readUInt16LE(view, 0);
  if (tableType !== 0x0002) return resolved;

  const tableHeaderSize = readUInt16LE(view, 2);
  let offset = tableHeaderSize;
  let globalStrings: string[] = [];

  while (offset + 8 <= view.byteLength) {
    const chunkType = readUInt16LE(view, offset);
    const chunkHeaderSize = readUInt16LE(view, offset + 2);
    const chunkSize = readUInt32LE(view, offset + 4);
    if (chunkSize < 8 || offset + chunkSize > view.byteLength) break;

    if (chunkType === 0x0001 && globalStrings.length === 0) {
      globalStrings = parseStringPool(view, offset);
    } else if (chunkType === 0x0200) {
      // RES_TABLE_PACKAGE_TYPE
      const pkgId = readUInt32LE(view, offset + 8);
      let pkgOffset = offset + chunkHeaderSize;
      const pkgEnd = offset + chunkSize;

      while (pkgOffset + 8 <= pkgEnd) {
        const subType = readUInt16LE(view, pkgOffset);
        const subHeaderSize = readUInt16LE(view, pkgOffset + 2);
        const subSize = readUInt32LE(view, pkgOffset + 4);
        if (subSize < 8 || pkgOffset + subSize > pkgEnd) break;

        if (subType === 0x0201) {
          // RES_TABLE_TYPE_TYPE
          const typeId = view.getUint8(pkgOffset + 8);
          const entryCount = readUInt32LE(view, pkgOffset + 12);
          const entriesStart = readUInt32LE(view, pkgOffset + 16);
          const offsetsBase = pkgOffset + subHeaderSize;
          const entriesBase = pkgOffset + entriesStart;

          for (let entryIdx = 0; entryIdx < entryCount; entryIdx++) {
            const resId = ((pkgId & 0xff) << 24) | ((typeId & 0xff) << 16) | (entryIdx & 0xffff);
            if (!targetIds.has(resId)) continue;
            const offPos = offsetsBase + entryIdx * 4;
            if (offPos + 4 > pkgOffset + subSize) break;
            const entryOffset = readUInt32LE(view, offPos);
            if (entryOffset === 0xffffffff) continue;

            const entryPos = entriesBase + entryOffset;
            if (entryPos + 16 > pkgOffset + subSize) continue;
            const entrySize = readUInt16LE(view, entryPos);
            const entryFlags = readUInt16LE(view, entryPos + 2);
            if ((entryFlags & 0x0001) !== 0) continue; // skip bag/complex entries

            const valPos = entryPos + entrySize;
            if (valPos + 8 > pkgOffset + subSize) continue;
            const dataType = view.getUint8(valPos + 3);
            const data = readUInt32LE(view, valPos + 4);

            if (dataType === 0x03 && data < globalStrings.length) {
              const strVal = globalStrings[data];
              if (strVal) {
                const list = resolved.get(resId) ?? [];
                if (!list.includes(strVal)) list.push(strVal);
                resolved.set(resId, list);
              }
            }
          }
        }

        pkgOffset += subSize;
      }
    }

    offset += chunkSize;
  }

  return resolved;
}

function humanizeAppName(packageName: string, fileName: string): string {
  const base = packageName
    ? packageName.split('.').filter((p) => !['com', 'org', 'net', 'io', 'app', 'android'].includes(p.toLowerCase())).pop() || packageName
    : fileName.replace(/\.apk$/i, '');
  return base
    .replace(/[_-]+/g, ' ')
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .replace(/\b\w/g, (c) => c.toUpperCase())
    .trim()
    .slice(0, 80) || 'Android App';
}

function inferCategory(packageName: string, name: string, permissions: string[]): AppCategory {
  const hay = `${packageName} ${name}`.toLowerCase();
  if (/game|craft|chess|puzzle|race|arcade|shooter|battle|quest|play/.test(hay)) return 'Games';
  if (/cam|photo|lens|gallery|edit|filter|pixel|snap/.test(hay)) return 'Photography';
  if (/bank|pay|wallet|finance|money|crypto|budget|invest|upi/.test(hay)) return 'Finance';
  if (/chat|msg|social|talk|meet|forum|community|gram/.test(hay)) return 'Social';
  if (/note|task|todo|doc|office|mail|calendar|drive|work|scan/.test(hay)) return 'Productivity';
  if (/learn|edu|study|quiz|school|course|math|lang/.test(hay)) return 'Education';
  if (/music|video|stream|tv|radio|podcast|player|media|tube/.test(hay)) return 'Entertainment';
  if (permissions.includes('CAMERA') && permissions.includes('RECORD_AUDIO')) return 'Photography';
  return 'Tools';
}

async function normalizeImageToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve) => {
    const url = URL.createObjectURL(blob);
    const img = new Image();
    img.onload = () => {
      try {
        const size = 192;
        const canvas = document.createElement('canvas');
        canvas.width = size;
        canvas.height = size;
        const ctx = canvas.getContext('2d');
        if (ctx) {
          ctx.clearRect(0, 0, size, size);
          ctx.drawImage(img, 0, 0, size, size);
          const dataUrl = canvas.toDataURL('image/png');
          URL.revokeObjectURL(url);
          resolve(dataUrl.length <= 115000 ? dataUrl : '');
          return;
        }
      } catch {
        // Fallback below
      }
      URL.revokeObjectURL(url);
      resolve('');
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      resolve('');
    };
    img.src = url;
  });
}

function rankIconCandidate(path: string): number {
  const lower = path.toLowerCase();
  let score = 0;
  if (lower.endsWith('.png') || lower.endsWith('.webp')) score += 100;
  else return -1;

  if (lower.includes('ic_launcher_round')) score += 35;
  else if (lower.includes('ic_launcher')) score += 50;
  else if (lower.includes('app_icon') || lower.includes('icon')) score += 25;

  if (lower.includes('xxxhdpi')) score += 40;
  else if (lower.includes('xxhdpi')) score += 32;
  else if (lower.includes('xhdpi')) score += 24;
  else if (lower.includes('hdpi')) score += 16;
  else if (lower.includes('mdpi')) score += 8;

  if (lower.includes('foreground')) score -= 10;
  if (lower.includes('background')) score -= 30;
  if (lower.includes('notification') || lower.includes('stat_')) score -= 40;
  return score;
}

async function computeSha256Hex(buffer: ArrayBuffer): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', buffer);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

export async function parseApkFile(file: File): Promise<ParsedApkMetadata> {
  if (!file.name.toLowerCase().endsWith('.apk')) {
    throw new Error('Please upload a valid .apk file.');
  }

  const buffer = await file.arrayBuffer();
  const sha256 = await computeSha256Hex(buffer);

  let zip: JSZip;
  try {
    zip = await JSZip.loadAsync(buffer);
  } catch {
    throw new Error('Could not read APK archive. Make sure the file is a valid Android APK.');
  }

  const manifestEntry = zip.file('AndroidManifest.xml');
  if (!manifestEntry) {
    throw new Error('AndroidManifest.xml was not found inside this APK.');
  }

  const manifestBuf = await manifestEntry.async('arraybuffer');
  const manifest = parseBinaryManifest(manifestBuf);

  // Resolve resource IDs from resources.arsc if needed
  const resIdsToLookup = new Set<number>();
  if (!manifest.appLabel && manifest.appLabelResId) resIdsToLookup.add(manifest.appLabelResId);
  if (!manifest.appIconPath && manifest.appIconResId) resIdsToLookup.add(manifest.appIconResId);

  let resolvedResources = new Map<number, string[]>();
  const arscEntry = zip.file('resources.arsc');
  if (arscEntry && resIdsToLookup.size > 0) {
    const arscBuf = await arscEntry.async('arraybuffer');
    resolvedResources = parseResourcesArsc(arscBuf, resIdsToLookup);
  }

  let resolvedName = manifest.appLabel?.trim() || '';
  if (!resolvedName && manifest.appLabelResId) {
    const labelCandidates = resolvedResources.get(manifest.appLabelResId) ?? [];
    resolvedName = labelCandidates.find((s) => s.trim().length > 0)?.trim() || '';
  }

  const safePackageName =
    manifest.packageName && /^[a-zA-Z][a-zA-Z0-9_]*(\.[a-zA-Z0-9_]+)+$/.test(manifest.packageName)
      ? manifest.packageName
      : `app.openplay.${file.name.replace(/[^a-zA-Z0-9]/g, '').toLowerCase() || 'package'}`;

  if (!resolvedName) {
    resolvedName = humanizeAppName(safePackageName, file.name);
  }

  // Extract icon binary
  const iconCandidates: string[] = [];
  if (manifest.appIconPath) iconCandidates.push(manifest.appIconPath);
  if (manifest.appIconResId) {
    const iconPaths = resolvedResources.get(manifest.appIconResId) ?? [];
    iconCandidates.push(...iconPaths);
  }

  const zipFiles = Object.keys(zip.files);
  for (const path of zipFiles) {
    if (
      (path.startsWith('res/mipmap') || path.startsWith('res/drawable')) &&
      (path.endsWith('.png') || path.endsWith('.webp'))
    ) {
      if (!iconCandidates.includes(path)) {
        iconCandidates.push(path);
      }
    }
  }

  const rankedIcons = iconCandidates
    .map((path) => ({ path, score: rankIconCandidate(path) }))
    .filter((item) => item.score >= 0 && zip.file(item.path))
    .sort((a, b) => b.score - a.score);

  let iconDataUrl = '';
  for (const candidate of rankedIcons.slice(0, 5)) {
    const fileEntry = zip.file(candidate.path);
    if (!fileEntry) continue;
    const blob = await fileEntry.async('blob');
    const mime = candidate.path.endsWith('.webp') ? 'image/webp' : 'image/png';
    const dataUrl = await normalizeImageToDataUrl(new Blob([blob], { type: mime }));
    if (dataUrl) {
      iconDataUrl = dataUrl;
      break;
    }
  }

  // Extract supported ABIs from lib/
  const abiSet = new Set<string>();
  for (const p of zipFiles) {
    const match = /^lib\/([^/]+)\//.exec(p);
    if (match?.[1]) abiSet.add(match[1]);
  }
  const abis = abiSet.size > 0 ? Array.from(abiSet).slice(0, 6) : ['universal'];

  const permissions = manifest.permissions.slice(0, 40);
  const suggestedCategory = inferCategory(safePackageName, resolvedName, permissions);
  const minAndroidVersion = sdkToAndroidVersion(manifest.minSdk);
  const mbSize = (file.size / (1024 * 1024)).toFixed(2);

  const suggestedSummary = `${resolvedName} v${manifest.versionName} for ${minAndroidVersion} (${mbSize} MB)`.slice(0, 160);
  const suggestedDescription = [
    `${resolvedName} (${safePackageName}) — published directly via OpenPlay APK extraction.`,
    '',
    `Version: ${manifest.versionName} (Build ${manifest.versionCode})`,
    `Compatibility: ${minAndroidVersion} (Target API ${manifest.targetSdk})`,
    `Architectures: ${abis.join(', ')}`,
    permissions.length > 0
      ? `Permissions declared: ${permissions.slice(0, 12).join(', ')}${permissions.length > 12 ? ` (+${permissions.length - 12} more)` : ''}`
      : 'Permissions declared: No special runtime permissions required.',
  ].join('\n');

  return {
    packageName: safePackageName,
    name: resolvedName.slice(0, 80),
    versionName: manifest.versionName.slice(0, 40),
    versionCode: manifest.versionCode,
    minSdk: manifest.minSdk,
    targetSdk: manifest.targetSdk,
    minAndroidVersion,
    sizeBytes: file.size,
    sha256,
    iconDataUrl,
    permissions,
    abis,
    suggestedCategory,
    suggestedContentRating: 'Everyone',
    suggestedSummary,
    suggestedDescription,
    apkFileName: file.name.slice(0, 160),
  };
}
