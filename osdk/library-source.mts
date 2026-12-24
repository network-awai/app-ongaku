// Canonical LibrarySource seam for network-awai/app-ongaku (AWAI-4516 / Bot item 1293, slice S6).
//
// Enforces:
// - The two-capability split between `library-read` (media/library enumeration) and
//   `audio-output` (audio/playback device access): `playback-denied` leaves every track
//   visible while forbidding playback, strictly distinct from `library-read` denied.
// - Album-order sorting (artist -> album -> disc/track sequenceKey -> title -> id),
//   compilation filing under albumArtist / "Various Artists" while preserving trackArtist,
//   and total-time summation that excludes unknown durations rather than counting them as zero.
// - Production mode fail-closed semantics: absent bridge -> BRIDGE_UNAVAILABLE,
//   denied read -> LIBRARY_READ_DENIED, denied output -> AUDIO_OUTPUT_PLAYBACK_DENIED,
//   invalid/cyclic/corrupt cursor or row -> MALFORMED_CURSOR. Production mode never accepts
//   fixture data and never fakes tracks.
import { hasCapability, MAX_DISCS, MAX_TRACKS_PER_DISC, sequenceKey } from "./domain-rules.mts";
import type { StoreView } from "./ontology-runtime.mts";

export const LIBRARY_READ_CAPABILITY = "library-read" as const;
export const AUDIO_OUTPUT_CAPABILITY = "audio-output" as const;
export const MEDIA_LIBRARY_PLATFORM_CAPABILITY = "media/library" as const;
export const AUDIO_PLAYBACK_PLATFORM_CAPABILITY = "audio/playback" as const;

export const ALBUM_ORDER = [
  ["artist", "asc"],
  ["album", "asc"],
  ["sequence", "asc"],
] as const;

export const ANDROID_MEDIA_STORE_PROJECTION = [
  "_id",
  "title",
  "artist",
  "album_artist",
  "album",
  "year",
  "track",
  "disc_number",
  "cd_track_number",
  "duration",
  "_size",
  "mime_type",
  "is_music",
  "compilation",
  "content_uri",
] as const;

export const DEFAULT_MEDIA_STORE_PAGE_SIZE = 200;
export const DEFAULT_MAX_CURSOR_PAGES = 100;

export type LibraryCapability = typeof LIBRARY_READ_CAPABILITY | typeof AUDIO_OUTPUT_CAPABILITY;
export type LibrarySourceMode = "production" | "fixture";
export type LibrarySourceErrorCode =
  | "BRIDGE_UNAVAILABLE"
  | "LIBRARY_READ_DENIED"
  | "AUDIO_OUTPUT_PLAYBACK_DENIED"
  | "MALFORMED_CURSOR";

export type LibrarySourceErrorState =
  | "denied"
  | "playback-denied"
  | "bridge-unavailable"
  | "malformed-cursor";

function defaultCapabilityForCode(code: LibrarySourceErrorCode): LibraryCapability {
  return code === "AUDIO_OUTPUT_PLAYBACK_DENIED" ? AUDIO_OUTPUT_CAPABILITY : LIBRARY_READ_CAPABILITY;
}

function defaultStateForCode(code: LibrarySourceErrorCode): LibrarySourceErrorState {
  switch (code) {
    case "LIBRARY_READ_DENIED":
      return "denied";
    case "AUDIO_OUTPUT_PLAYBACK_DENIED":
      return "playback-denied";
    case "BRIDGE_UNAVAILABLE":
      return "bridge-unavailable";
    case "MALFORMED_CURSOR":
      return "malformed-cursor";
  }
}

export class LibrarySourceError extends Error {
  readonly code: LibrarySourceErrorCode;
  readonly capability: LibraryCapability;
  readonly state: LibrarySourceErrorState;
  readonly detail?: string;

  constructor(
    code: LibrarySourceErrorCode,
    opts: { capability?: LibraryCapability; detail?: string; message?: string } = {},
  ) {
    const message = opts.message ?? (opts.detail ? `${code}: ${opts.detail}` : code);
    super(message);
    this.name = "LibrarySourceError";
    this.code = code;
    this.capability = opts.capability ?? defaultCapabilityForCode(code);
    this.state = defaultStateForCode(code);
    if (opts.detail !== undefined) {
      this.detail = opts.detail;
    }
  }
}

export function isLibrarySourceError(value: unknown): value is LibrarySourceError {
  return value instanceof LibrarySourceError;
}

export function isLibraryReadDenied(value: unknown): boolean {
  if (!value || typeof value !== "object") return false;
  if (isLibrarySourceError(value)) {
    return value.code === "LIBRARY_READ_DENIED";
  }
  const candidate = value as { code?: unknown; state?: unknown; capability?: unknown };
  if (candidate.code === "LIBRARY_READ_DENIED") return true;
  if (candidate.code === "AUDIO_OUTPUT_PLAYBACK_DENIED") return false;
  return candidate.state === "denied" && candidate.capability === LIBRARY_READ_CAPABILITY;
}

export function isPlaybackDenied(value: unknown): boolean {
  if (!value || typeof value !== "object") return false;
  if (isLibrarySourceError(value)) {
    return value.code === "AUDIO_OUTPUT_PLAYBACK_DENIED";
  }
  const candidate = value as {
    code?: unknown;
    state?: unknown;
    capability?: unknown;
    playback?: { state?: unknown; capability?: unknown };
  };
  if (candidate.code === "AUDIO_OUTPUT_PLAYBACK_DENIED") return true;
  if (candidate.code === "LIBRARY_READ_DENIED") return false;
  if (candidate.state === "playback-denied" && candidate.capability === AUDIO_OUTPUT_CAPABILITY) return true;
  if (candidate.playback && candidate.playback.state === "playback-denied" && candidate.playback.capability === AUDIO_OUTPUT_CAPABILITY) {
    return true;
  }
  return false;
}

export function isBridgeUnavailable(value: unknown): boolean {
  if (!value || typeof value !== "object") return false;
  if (isLibrarySourceError(value)) {
    return value.code === "BRIDGE_UNAVAILABLE";
  }
  const candidate = value as { code?: unknown; state?: unknown };
  return candidate.code === "BRIDGE_UNAVAILABLE" || candidate.state === "bridge-unavailable";
}

export function isMalformedCursor(value: unknown): boolean {
  if (!value || typeof value !== "object") return false;
  if (isLibrarySourceError(value)) {
    return value.code === "MALFORMED_CURSOR";
  }
  const candidate = value as { code?: unknown; state?: unknown };
  return candidate.code === "MALFORMED_CURSOR" || candidate.state === "malformed-cursor";
}

export interface LibrarySourceDescriptor {
  readonly id: "app-ongaku/library";
  readonly itemKind: "track";
  readonly label: string;
  readonly mode: LibrarySourceMode;
  readonly capability: typeof LIBRARY_READ_CAPABILITY;
  readonly platformCapability: typeof MEDIA_LIBRARY_PLATFORM_CAPABILITY;
  readonly playbackCapability: typeof AUDIO_OUTPUT_CAPABILITY;
  readonly playbackPlatformCapability: typeof AUDIO_PLAYBACK_PLATFORM_CAPABILITY;
  readonly order: typeof ALBUM_ORDER;
}

export interface LibraryItemAttributes {
  readonly title: string;
  readonly artist: string;
  readonly trackArtist?: string;
  readonly album?: string;
  readonly year?: number;
  readonly discNumber?: number;
  readonly trackNumber?: number;
  readonly sequence?: number;
  readonly duration?: number;
  readonly durationMs?: number;
  readonly size?: number;
  readonly path?: string;
  readonly mimeType?: string;
}

export interface LibraryListingItem {
  readonly id: string;
  readonly kind: "track";
  readonly label: string;
  readonly attributes: LibraryItemAttributes;
}

export interface LibraryTotalTime {
  readonly seconds: number;
  readonly known: number;
  readonly unknown: number;
}

export type PlaybackAccessState =
  | {
      readonly state: "granted";
      readonly capability: typeof AUDIO_OUTPUT_CAPABILITY;
      readonly platformCapability: typeof AUDIO_PLAYBACK_PLATFORM_CAPABILITY;
      readonly playable: true;
    }
  | {
      readonly state: "playback-denied";
      readonly capability: typeof AUDIO_OUTPUT_CAPABILITY;
      readonly platformCapability: typeof AUDIO_PLAYBACK_PLATFORM_CAPABILITY;
      readonly playable: false;
      readonly code: "AUDIO_OUTPUT_PLAYBACK_DENIED";
      readonly reason: string;
    };

export interface LibraryCursorSummary {
  readonly pageCount: number;
  readonly scannedRows: number;
  readonly returnedItems: number;
  readonly totalCount: number | undefined;
  readonly empty: boolean;
}

export interface LibraryListingResult {
  readonly state: "granted";
  readonly mode: LibrarySourceMode;
  readonly capability: typeof LIBRARY_READ_CAPABILITY;
  readonly platformCapability: typeof MEDIA_LIBRARY_PLATFORM_CAPABILITY;
  readonly items: readonly LibraryListingItem[];
  readonly totalTime: LibraryTotalTime;
  readonly playback: PlaybackAccessState;
  readonly cursor: LibraryCursorSummary;
}

export type LibraryReadOutcome =
  | ({ readonly ok: true } & LibraryListingResult)
  | {
      readonly ok: false;
      readonly mode: LibrarySourceMode;
      readonly state: LibrarySourceErrorState;
      readonly code: LibrarySourceErrorCode;
      readonly capability: LibraryCapability;
      readonly detail?: string;
      readonly error: LibrarySourceError;
    };

export interface MediaStoreAudioRow {
  readonly id?: unknown;
  readonly contentUri?: unknown;
  readonly path?: unknown;
  readonly title?: unknown;
  readonly artist?: unknown;
  readonly albumArtist?: unknown;
  readonly album?: unknown;
  readonly year?: unknown;
  readonly track?: unknown;
  readonly discNumber?: unknown;
  readonly trackNumber?: unknown;
  readonly cdTrackNumber?: unknown;
  readonly durationMs?: unknown;
  readonly sizeBytes?: unknown;
  readonly mimeType?: unknown;
  readonly isMusic?: unknown;
  readonly isCompilation?: unknown;
}

export interface MediaStoreQueryRequest {
  readonly scope: string;
  readonly cursor: string | null;
  readonly pageSize: number;
  readonly musicOnly: boolean;
  readonly projection: readonly string[];
}

export type MediaStoreCursorResponse =
  | {
      readonly status: "ok";
      readonly rows: readonly MediaStoreAudioRow[];
      readonly totalCount?: number | null;
      readonly nextCursor?: string | null;
    }
  | {
      readonly status: "denied";
      readonly permission?: string;
      readonly reason?: string;
    };

export type AudioOutputBridgeStatus =
  | { readonly status: "granted" }
  | { readonly status: "denied"; readonly reason?: string }
  | { readonly status: "unavailable"; readonly reason?: string };

export interface DeviceAudioBridge {
  readonly kind: "android-mediastore" | "test";
  queryMediaStore(request: MediaStoreQueryRequest): Promise<MediaStoreCursorResponse>;
  checkAudioOutput?(): Promise<AudioOutputBridgeStatus>;
}

export interface LibraryGrantRecord {
  readonly capability?: string;
  readonly grantedTo?: string;
  readonly isActive?: boolean;
}

export type GrantChecker = (capability: LibraryCapability) => boolean;
export type LibraryGrantInput = StoreView | readonly LibraryGrantRecord[] | GrantChecker;

export interface FixtureLibraryEntry {
  readonly path: string;
  readonly title?: string;
  readonly artist?: string;
  readonly albumArtist?: string;
  readonly album?: string;
  readonly year?: number;
  readonly disc?: number;
  readonly track?: number;
  readonly duration?: number;
  readonly size?: number;
  readonly compilation?: boolean;
  readonly mimeType?: string;
}

export interface LibrarySource {
  descriptor(): LibrarySourceDescriptor;
  enumerate(): Promise<LibraryListingResult>;
  read(): Promise<LibraryReadOutcome>;
  checkPlayback(): Promise<PlaybackAccessState>;
  assertPlayback(trackId?: string): Promise<void>;
}

function isStoreView(value: LibraryGrantInput): value is StoreView {
  return typeof value === "object" && value !== null && !Array.isArray(value) && typeof (value as StoreView).list === "function";
}

export function createGrantChecker(grants: LibraryGrantInput, owner?: string): GrantChecker {
  if (typeof grants === "function") {
    return grants;
  }
  if (isStoreView(grants)) {
    return (capability) => hasCapability(grants, owner, capability);
  }
  return (capability) =>
    grants.some(
      (g) => (owner === undefined || g.grantedTo === owner) && g.capability === capability && g.isActive === true,
    );
}

function cleanText(value: unknown, field: string): string | undefined {
  if (value === undefined || value === null) return undefined;
  if (typeof value !== "string") {
    throw new LibrarySourceError("MALFORMED_CURSOR", { detail: `${field} must be a string` });
  }
  const trimmed = value.trim();
  if (!trimmed || trimmed.toLowerCase() === "<unknown>") return undefined;
  return trimmed;
}

function parseFlag(value: unknown, field: string): boolean | undefined {
  if (value === undefined || value === null) return undefined;
  if (typeof value === "boolean") return value;
  if (value === 0) return false;
  if (value === 1) return true;
  throw new LibrarySourceError("MALFORMED_CURSOR", { detail: `${field} must be boolean or 0/1` });
}

function normalizeArtistText(value: unknown): string | undefined {
  if (value === undefined || value === null || typeof value !== "string") return undefined;
  const trimmed = value.trim();
  if (!trimmed || trimmed.toLowerCase() === "<unknown>") return undefined;
  return trimmed;
}

export function sortableArtist(input: {
  readonly albumArtist?: unknown;
  readonly artist?: unknown;
  readonly isCompilation?: unknown;
}): string {
  const albumArtist = normalizeArtistText(input.albumArtist);
  if (albumArtist) return albumArtist;
  if (input.isCompilation === true || input.isCompilation === 1) return "Various Artists";
  return normalizeArtistText(input.artist) ?? "";
}

const SLASH_PAIR_RE = /^(\d+)(?:\s*\/\s*(\d+))?$/;

function parseSlashPair(value: unknown, field: string): { index: number; total?: number } | undefined {
  if (value === undefined || value === null || value === "") return undefined;
  if (typeof value === "number") {
    if (!Number.isInteger(value) || !Number.isSafeInteger(value) || value < 0) {
      throw new LibrarySourceError("MALFORMED_CURSOR", { detail: `${field} must be a non-negative integer` });
    }
    if (value === 0) return undefined;
    return { index: value };
  }
  if (typeof value === "string") {
    const trimmed = value.trim();
    if (!trimmed) return undefined;
    const match = SLASH_PAIR_RE.exec(trimmed);
    if (!match) {
      throw new LibrarySourceError("MALFORMED_CURSOR", { detail: `${field} has invalid format` });
    }
    const index = Number(match[1]);
    const total = match[2] !== undefined ? Number(match[2]) : undefined;
    if (!Number.isSafeInteger(index) || (total !== undefined && (!Number.isSafeInteger(total) || total < 1 || index > total))) {
      throw new LibrarySourceError("MALFORMED_CURSOR", { detail: `${field} has out-of-bounds fraction` });
    }
    if (index === 0) return undefined;
    return { index, total };
  }
  throw new LibrarySourceError("MALFORMED_CURSOR", { detail: `${field} must be a number or N/M string` });
}

export function resolveTrackSequence(input: {
  readonly track?: unknown;
  readonly discNumber?: unknown;
  readonly trackNumber?: unknown;
  readonly cdTrackNumber?: unknown;
}): { readonly discNumber?: number; readonly trackNumber?: number; readonly sequence?: number } {
  let packedDisc: number | undefined;
  let packedTrack: number | undefined;

  if (input.track !== undefined && input.track !== null) {
    if (typeof input.track !== "number" || !Number.isInteger(input.track) || !Number.isSafeInteger(input.track) || input.track < 0) {
      throw new LibrarySourceError("MALFORMED_CURSOR", { detail: "track must be a non-negative integer" });
    }
    if (input.track >= 1000) {
      packedDisc = Math.floor(input.track / 1000);
      packedTrack = input.track % 1000;
      if (packedTrack === 0) {
        throw new LibrarySourceError("MALFORMED_CURSOR", { detail: "packed track number has track component 0" });
      }
      if (packedDisc < 1 || packedDisc > MAX_DISCS) {
        throw new LibrarySourceError("MALFORMED_CURSOR", { detail: `packed disc number out of range: ${packedDisc}` });
      }
      if (packedTrack < 1 || packedTrack > MAX_TRACKS_PER_DISC) {
        throw new LibrarySourceError("MALFORMED_CURSOR", { detail: `packed track number out of range: ${packedTrack}` });
      }
    } else if (input.track > 0) {
      packedTrack = input.track;
    }
  }

  const discPair = parseSlashPair(input.discNumber, "discNumber");
  const trackPair = parseSlashPair(input.trackNumber, "trackNumber");
  const cdTrackPair = parseSlashPair(input.cdTrackNumber, "cdTrackNumber");

  if (discPair && (discPair.index < 1 || discPair.index > MAX_DISCS)) {
    throw new LibrarySourceError("MALFORMED_CURSOR", { detail: `discNumber out of range: ${discPair.index}` });
  }
  if (trackPair && (trackPair.index < 1 || trackPair.index > MAX_TRACKS_PER_DISC)) {
    throw new LibrarySourceError("MALFORMED_CURSOR", { detail: `trackNumber out of range: ${trackPair.index}` });
  }
  if (cdTrackPair && (cdTrackPair.index < 1 || cdTrackPair.index > MAX_TRACKS_PER_DISC)) {
    throw new LibrarySourceError("MALFORMED_CURSOR", { detail: `cdTrackNumber out of range: ${cdTrackPair.index}` });
  }

  if (discPair && packedDisc !== undefined && discPair.index !== packedDisc) {
    throw new LibrarySourceError("MALFORMED_CURSOR", { detail: "discNumber conflicts with packed track disc" });
  }
  if (trackPair && packedTrack !== undefined && trackPair.index !== packedTrack) {
    throw new LibrarySourceError("MALFORMED_CURSOR", { detail: "trackNumber conflicts with packed track number" });
  }
  if (trackPair && cdTrackPair && trackPair.index !== cdTrackPair.index) {
    throw new LibrarySourceError("MALFORMED_CURSOR", { detail: "trackNumber conflicts with cdTrackNumber" });
  }

  const resolvedTrack = trackPair?.index ?? cdTrackPair?.index ?? packedTrack;
  const resolvedDisc = discPair?.index ?? packedDisc;

  if (resolvedTrack === undefined) {
    return { discNumber: resolvedDisc, trackNumber: undefined, sequence: undefined };
  }

  const effectiveDisc = resolvedDisc ?? 1;
  return {
    discNumber: effectiveDisc,
    trackNumber: resolvedTrack,
    sequence: sequenceKey(effectiveDisc, resolvedTrack),
  };
}

const REMOTE_OR_UNSAFE_SCHEME_RE = /^(?:https?|wss?|javascript):/i;
const CONTENT_URI_RE = /^content:\/\//i;

function parseLocalRef(value: unknown, field: string, requireContentScheme: boolean): string | undefined {
  if (value === undefined || value === null) return undefined;
  if (typeof value !== "string") {
    throw new LibrarySourceError("MALFORMED_CURSOR", { detail: `${field} must be a string` });
  }
  const trimmed = value.trim();
  if (!trimmed) return undefined;
  if (REMOTE_OR_UNSAFE_SCHEME_RE.test(trimmed)) {
    throw new LibrarySourceError("MALFORMED_CURSOR", { detail: `${field} rejects remote or unsafe URI scheme` });
  }
  if (requireContentScheme && !CONTENT_URI_RE.test(trimmed)) {
    throw new LibrarySourceError("MALFORMED_CURSOR", { detail: `${field} must use content:// scheme` });
  }
  return trimmed;
}

export function parseMediaStoreRow(
  raw: unknown,
  opts: { readonly index: number; readonly musicOnly: boolean },
): LibraryListingItem | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    throw new LibrarySourceError("MALFORMED_CURSOR", { detail: `row[${opts.index}] must be an object` });
  }
  const row = raw as MediaStoreAudioRow;

  let id: string;
  if (typeof row.id === "string" && row.id.trim().length > 0) {
    id = row.id.trim();
  } else if (typeof row.id === "number" && Number.isSafeInteger(row.id) && row.id >= 1) {
    id = String(row.id);
  } else {
    throw new LibrarySourceError("MALFORMED_CURSOR", { detail: `row[${opts.index}].id is missing or invalid` });
  }

  const isMusic = parseFlag(row.isMusic, `row[${opts.index}].isMusic`);
  if (opts.musicOnly && isMusic === false) {
    return null;
  }

  const isCompilation = parseFlag(row.isCompilation, `row[${opts.index}].isCompilation`);
  const contentUri = parseLocalRef(row.contentUri, `row[${opts.index}].contentUri`, true);
  const filePath = parseLocalRef(row.path, `row[${opts.index}].path`, false);
  const rawTitle = cleanText(row.title, `row[${opts.index}].title`);
  const rawArtist = cleanText(row.artist, `row[${opts.index}].artist`);
  const rawAlbumArtist = cleanText(row.albumArtist, `row[${opts.index}].albumArtist`);
  const album = cleanText(row.album, `row[${opts.index}].album`);
  const mimeType = cleanText(row.mimeType, `row[${opts.index}].mimeType`);

  let year: number | undefined;
  if (row.year !== undefined && row.year !== null && row.year !== 0) {
    if (typeof row.year !== "number" || !Number.isInteger(row.year) || row.year < 1800 || row.year > 2100) {
      throw new LibrarySourceError("MALFORMED_CURSOR", { detail: `row[${opts.index}].year out of range` });
    }
    year = row.year;
  }

  let durationMs: number | undefined;
  let duration: number | undefined;
  if (row.durationMs !== undefined && row.durationMs !== null) {
    if (typeof row.durationMs !== "number" || !Number.isFinite(row.durationMs) || row.durationMs < 0) {
      throw new LibrarySourceError("MALFORMED_CURSOR", { detail: `row[${opts.index}].durationMs must be a finite non-negative number` });
    }
    if (row.durationMs > 0) {
      durationMs = row.durationMs;
      duration = Math.max(1, Math.round(row.durationMs / 1000));
    }
  }

  let size: number | undefined;
  if (row.sizeBytes !== undefined && row.sizeBytes !== null) {
    if (typeof row.sizeBytes !== "number" || !Number.isSafeInteger(row.sizeBytes) || row.sizeBytes < 0) {
      throw new LibrarySourceError("MALFORMED_CURSOR", { detail: `row[${opts.index}].sizeBytes must be a non-negative integer` });
    }
    size = row.sizeBytes;
  }

  const seq = resolveTrackSequence({
    track: row.track,
    discNumber: row.discNumber,
    trackNumber: row.trackNumber,
    cdTrackNumber: row.cdTrackNumber,
  });

  const resolvedPath = contentUri ?? filePath;
  const title = rawTitle ?? resolvedPath ?? id;

  return {
    id,
    kind: "track",
    label: title,
    attributes: {
      title,
      artist: sortableArtist({ albumArtist: rawAlbumArtist, artist: rawArtist, isCompilation }),
      ...(rawArtist !== undefined ? { trackArtist: rawArtist } : {}),
      ...(album !== undefined ? { album } : {}),
      ...(year !== undefined ? { year } : {}),
      ...(seq.discNumber !== undefined ? { discNumber: seq.discNumber } : {}),
      ...(seq.trackNumber !== undefined ? { trackNumber: seq.trackNumber } : {}),
      ...(seq.sequence !== undefined ? { sequence: seq.sequence } : {}),
      ...(duration !== undefined ? { duration } : {}),
      ...(durationMs !== undefined ? { durationMs } : {}),
      ...(size !== undefined ? { size } : {}),
      ...(resolvedPath !== undefined ? { path: resolvedPath } : {}),
      ...(mimeType !== undefined ? { mimeType } : {}),
    },
  };
}

export function fixtureEntryToItem(entry: FixtureLibraryEntry): LibraryListingItem {
  const seq = resolveTrackSequence({
    discNumber: entry.disc,
    trackNumber: entry.track,
  });
  const title = entry.title?.trim() || entry.path;
  const rawArtist = normalizeArtistText(entry.artist);
  const rawAlbumArtist = normalizeArtistText(entry.albumArtist);
  const duration =
    entry.duration !== undefined && Number.isFinite(entry.duration) && entry.duration > 0 ? entry.duration : undefined;

  return {
    id: entry.path,
    kind: "track",
    label: title,
    attributes: {
      title,
      artist: sortableArtist({ albumArtist: rawAlbumArtist, artist: rawArtist, isCompilation: entry.compilation }),
      ...(rawArtist !== undefined ? { trackArtist: rawArtist } : {}),
      ...(entry.album !== undefined ? { album: entry.album } : {}),
      ...(entry.year !== undefined ? { year: entry.year } : {}),
      ...(seq.discNumber !== undefined ? { discNumber: seq.discNumber } : {}),
      ...(seq.trackNumber !== undefined ? { trackNumber: seq.trackNumber } : {}),
      ...(seq.sequence !== undefined ? { sequence: seq.sequence } : {}),
      ...(duration !== undefined ? { duration, durationMs: Math.round(duration * 1000) } : {}),
      ...(entry.size !== undefined ? { size: entry.size } : {}),
      path: entry.path,
      ...(entry.mimeType !== undefined ? { mimeType: entry.mimeType } : {}),
    },
  };
}

function compareTextAsc(a: string | undefined, b: string | undefined): number {
  const aEmpty = !a;
  const bEmpty = !b;
  if (aEmpty && bEmpty) return 0;
  if (aEmpty) return 1;
  if (bEmpty) return -1;
  const al = a.toLowerCase();
  const bl = b.toLowerCase();
  if (al < bl) return -1;
  if (al > bl) return 1;
  if (a < b) return -1;
  if (a > b) return 1;
  return 0;
}

function compareNumberAsc(a: number | undefined, b: number | undefined): number {
  const aMissing = a === undefined;
  const bMissing = b === undefined;
  if (aMissing && bMissing) return 0;
  if (aMissing) return 1;
  if (bMissing) return -1;
  return a - b;
}

export function sortAlbumOrder(items: readonly LibraryListingItem[]): LibraryListingItem[] {
  return [...items].sort((left, right) => {
    const byArtist = compareTextAsc(left.attributes.artist, right.attributes.artist);
    if (byArtist !== 0) return byArtist;
    const byAlbum = compareTextAsc(left.attributes.album, right.attributes.album);
    if (byAlbum !== 0) return byAlbum;
    const bySequence = compareNumberAsc(left.attributes.sequence, right.attributes.sequence);
    if (bySequence !== 0) return bySequence;
    const byTitle = compareTextAsc(left.attributes.title, right.attributes.title);
    if (byTitle !== 0) return byTitle;
    return compareTextAsc(left.id, right.id);
  });
}

export function computeTotalTime(items: readonly LibraryListingItem[]): LibraryTotalTime {
  let seconds = 0;
  let known = 0;
  for (const item of items) {
    const d = item.attributes.duration;
    if (typeof d === "number" && Number.isFinite(d) && d > 0) {
      seconds += d;
      known += 1;
    }
  }
  return {
    seconds,
    known,
    unknown: items.length - known,
  };
}

export function validateMediaStoreCursorPage(
  raw: unknown,
  opts: { readonly seenCursors: ReadonlySet<string> },
): {
  readonly rows: readonly unknown[];
  readonly totalCount: number | undefined;
  readonly nextCursor: string | undefined;
} {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    throw new LibrarySourceError("MALFORMED_CURSOR", { detail: "cursor response must be an object" });
  }
  const page = raw as Record<string, unknown>;
  if (page.status === "denied") {
    const reason =
      typeof page.reason === "string" && page.reason.trim()
        ? page.reason.trim()
        : typeof page.permission === "string" && page.permission.trim()
          ? page.permission.trim()
          : "platform-mediastore-denied";
    throw new LibrarySourceError("LIBRARY_READ_DENIED", { detail: reason });
  }
  if (page.status !== "ok") {
    throw new LibrarySourceError("MALFORMED_CURSOR", { detail: `unexpected cursor status: ${String(page.status)}` });
  }
  if (!Array.isArray(page.rows)) {
    throw new LibrarySourceError("MALFORMED_CURSOR", { detail: "cursor rows must be an array" });
  }

  let totalCount: number | undefined;
  if (page.totalCount !== undefined && page.totalCount !== null) {
    if (typeof page.totalCount !== "number" || !Number.isSafeInteger(page.totalCount) || page.totalCount < 0) {
      throw new LibrarySourceError("MALFORMED_CURSOR", { detail: "cursor totalCount must be a non-negative integer" });
    }
    if (page.totalCount < page.rows.length) {
      throw new LibrarySourceError("MALFORMED_CURSOR", { detail: "cursor totalCount is smaller than rows length" });
    }
    totalCount = page.totalCount;
  }

  let nextCursor: string | undefined;
  if (page.nextCursor !== undefined && page.nextCursor !== null) {
    if (typeof page.nextCursor !== "string") {
      throw new LibrarySourceError("MALFORMED_CURSOR", { detail: "nextCursor must be a string" });
    }
    const trimmed = page.nextCursor.trim();
    if (!trimmed) {
      throw new LibrarySourceError("MALFORMED_CURSOR", { detail: "nextCursor must not be empty" });
    }
    if (page.rows.length === 0) {
      throw new LibrarySourceError("MALFORMED_CURSOR", { detail: "nextCursor returned with empty rows" });
    }
    if (opts.seenCursors.has(trimmed)) {
      throw new LibrarySourceError("MALFORMED_CURSOR", { detail: `cursor cycle detected: ${trimmed}` });
    }
    nextCursor = trimmed;
  }

  return { rows: page.rows, totalCount, nextCursor };
}

function makeDescriptor(scope: string, mode: LibrarySourceMode): LibrarySourceDescriptor {
  return {
    id: "app-ongaku/library",
    itemKind: "track",
    label: scope,
    mode,
    capability: LIBRARY_READ_CAPABILITY,
    platformCapability: MEDIA_LIBRARY_PLATFORM_CAPABILITY,
    playbackCapability: AUDIO_OUTPUT_CAPABILITY,
    playbackPlatformCapability: AUDIO_PLAYBACK_PLATFORM_CAPABILITY,
    order: ALBUM_ORDER,
  };
}

function playbackGranted(): PlaybackAccessState {
  return {
    state: "granted",
    capability: AUDIO_OUTPUT_CAPABILITY,
    platformCapability: AUDIO_PLAYBACK_PLATFORM_CAPABILITY,
    playable: true,
  };
}

function playbackDeniedState(reason: string): PlaybackAccessState {
  return {
    state: "playback-denied",
    capability: AUDIO_OUTPUT_CAPABILITY,
    platformCapability: AUDIO_PLAYBACK_PLATFORM_CAPABILITY,
    playable: false,
    code: "AUDIO_OUTPUT_PLAYBACK_DENIED",
    reason,
  };
}

function mapBridgeThrownError(err: unknown, context: "read" | "playback"): LibrarySourceError {
  if (isLibrarySourceError(err)) return err;
  const text = err instanceof Error ? err.message : String(err);
  const lower = text.toLowerCase();
  if (
    lower.includes("permission") ||
    lower.includes("denied") ||
    lower.includes("securityexception") ||
    lower.includes("unauthorized")
  ) {
    return new LibrarySourceError(
      context === "playback" ? "AUDIO_OUTPUT_PLAYBACK_DENIED" : "LIBRARY_READ_DENIED",
      { detail: text },
    );
  }
  if (
    lower.includes("no-host") ||
    lower.includes("unavailable") ||
    lower.includes("not-installed") ||
    lower.includes("bridge")
  ) {
    return new LibrarySourceError("BRIDGE_UNAVAILABLE", {
      capability: context === "playback" ? AUDIO_OUTPUT_CAPABILITY : LIBRARY_READ_CAPABILITY,
      detail: text,
    });
  }
  return new LibrarySourceError("MALFORMED_CURSOR", { detail: text });
}

function toReadOutcome(mode: LibrarySourceMode, err: unknown): LibraryReadOutcome {
  const error = isLibrarySourceError(err) ? err : mapBridgeThrownError(err, "read");
  return {
    ok: false,
    mode,
    state: error.state,
    code: error.code,
    capability: error.capability,
    ...(error.detail !== undefined ? { detail: error.detail } : {}),
    error,
  };
}

export interface ProductionLibrarySourceOptions {
  readonly scope?: string;
  readonly bridge: DeviceAudioBridge | null | undefined;
  readonly grants?: LibraryGrantInput;
  readonly owner?: string;
  readonly musicOnly?: boolean;
  readonly pageSize?: number;
  readonly maxPages?: number;
}

export function createProductionLibrarySource(opts: ProductionLibrarySourceOptions): LibrarySource {
  const scope = opts.scope ?? "Library";
  const bridge = opts.bridge ?? null;
  const hasGrant = opts.grants !== undefined ? createGrantChecker(opts.grants, opts.owner) : undefined;
  const musicOnly = opts.musicOnly ?? true;
  const pageSize = opts.pageSize ?? DEFAULT_MEDIA_STORE_PAGE_SIZE;
  const maxPages = opts.maxPages ?? DEFAULT_MAX_CURSOR_PAGES;

  async function checkPlayback(): Promise<PlaybackAccessState> {
    if (hasGrant && !hasGrant(AUDIO_OUTPUT_CAPABILITY)) {
      return playbackDeniedState("audio-output grant is not active");
    }
    if (!bridge) {
      return playbackDeniedState("audio output bridge is unavailable");
    }
    if (!bridge.checkAudioOutput) {
      return playbackGranted();
    }
    try {
      const status = await bridge.checkAudioOutput();
      if (!status || typeof status !== "object") {
        return playbackDeniedState("audio output status response is invalid");
      }
      if (status.status === "granted") {
        return playbackGranted();
      }
      if (status.status === "denied") {
        return playbackDeniedState(status.reason?.trim() || "audio output denied by platform");
      }
      if (status.status === "unavailable") {
        return playbackDeniedState(status.reason?.trim() || "audio output unavailable on platform");
      }
      return playbackDeniedState("audio output status is unknown");
    } catch (err) {
      const mapped = mapBridgeThrownError(err, "playback");
      return playbackDeniedState(mapped.detail ?? mapped.message);
    }
  }

  async function assertPlayback(trackId?: string): Promise<void> {
    if (hasGrant && !hasGrant(AUDIO_OUTPUT_CAPABILITY)) {
      throw new LibrarySourceError("AUDIO_OUTPUT_PLAYBACK_DENIED", {
        detail: trackId ? `audio-output grant required to play ${trackId}` : "audio-output grant is not active",
      });
    }
    if (!bridge) {
      throw new LibrarySourceError("BRIDGE_UNAVAILABLE", {
        capability: AUDIO_OUTPUT_CAPABILITY,
        detail: "device audio bridge is absent",
      });
    }
    const playback = await checkPlayback();
    if (playback.state === "playback-denied") {
      throw new LibrarySourceError("AUDIO_OUTPUT_PLAYBACK_DENIED", {
        detail: playback.reason,
      });
    }
  }

  async function enumerate(): Promise<LibraryListingResult> {
    if (hasGrant && !hasGrant(LIBRARY_READ_CAPABILITY)) {
      throw new LibrarySourceError("LIBRARY_READ_DENIED", {
        detail: "library-read grant is not active",
      });
    }
    if (!bridge) {
      throw new LibrarySourceError("BRIDGE_UNAVAILABLE", {
        capability: LIBRARY_READ_CAPABILITY,
        detail: "device audio bridge is absent",
      });
    }

    const seenCursors = new Set<string>();
    const seenIds = new Set<string>();
    const items: LibraryListingItem[] = [];
    let cursor: string | null = null;
    let pageCount = 0;
    let scannedRows = 0;
    let declaredTotalCount: number | undefined;

    for (;;) {
      pageCount += 1;
      if (pageCount > maxPages) {
        throw new LibrarySourceError("MALFORMED_CURSOR", { detail: `exceeded maxPages (${maxPages})` });
      }

      let rawPage: unknown;
      try {
        rawPage = await bridge.queryMediaStore({
          scope,
          cursor,
          pageSize,
          musicOnly,
          projection: ANDROID_MEDIA_STORE_PROJECTION,
        });
      } catch (err) {
        throw mapBridgeThrownError(err, "read");
      }

      const page = validateMediaStoreCursorPage(rawPage, { seenCursors });

      if (page.totalCount !== undefined) {
        if (declaredTotalCount !== undefined && declaredTotalCount !== page.totalCount) {
          throw new LibrarySourceError("MALFORMED_CURSOR", {
            detail: `totalCount changed from ${declaredTotalCount} to ${page.totalCount}`,
          });
        }
        declaredTotalCount = page.totalCount;
      }

      for (let i = 0; i < page.rows.length; i += 1) {
        const parsed = parseMediaStoreRow(page.rows[i], { index: scannedRows + i, musicOnly });
        if (!parsed) continue;
        if (seenIds.has(parsed.id)) {
          throw new LibrarySourceError("MALFORMED_CURSOR", { detail: `duplicate track id: ${parsed.id}` });
        }
        seenIds.add(parsed.id);
        items.push(parsed);
      }
      scannedRows += page.rows.length;

      if (declaredTotalCount !== undefined && scannedRows > declaredTotalCount) {
        throw new LibrarySourceError("MALFORMED_CURSOR", {
          detail: `scanned rows (${scannedRows}) exceed declared totalCount (${declaredTotalCount})`,
        });
      }

      if (page.nextCursor === undefined) {
        if (declaredTotalCount !== undefined && scannedRows !== declaredTotalCount) {
          throw new LibrarySourceError("MALFORMED_CURSOR", {
            detail: `cursor ended at ${scannedRows} rows but totalCount is ${declaredTotalCount}`,
          });
        }
        break;
      }
      seenCursors.add(page.nextCursor);
      cursor = page.nextCursor;
    }

    const sorted = sortAlbumOrder(items);
    const totalTime = computeTotalTime(sorted);
    const playback = await checkPlayback();

    return {
      state: "granted",
      mode: "production",
      capability: LIBRARY_READ_CAPABILITY,
      platformCapability: MEDIA_LIBRARY_PLATFORM_CAPABILITY,
      items: sorted,
      totalTime,
      playback,
      cursor: {
        pageCount,
        scannedRows,
        returnedItems: sorted.length,
        totalCount: declaredTotalCount,
        empty: sorted.length === 0,
      },
    };
  }

  async function read(): Promise<LibraryReadOutcome> {
    try {
      const result = await enumerate();
      return { ok: true, ...result };
    } catch (err) {
      return toReadOutcome("production", err);
    }
  }

  return {
    descriptor: () => makeDescriptor(scope, "production"),
    enumerate,
    read,
    checkPlayback,
    assertPlayback,
  };
}

export interface FixtureLibrarySourceOptions {
  readonly scope?: string;
  readonly entries: readonly FixtureLibraryEntry[];
  readonly grants?: LibraryGrantInput;
  readonly owner?: string;
  readonly libraryReadDenied?: boolean;
  readonly playbackDenied?: boolean;
}

export function createFixtureLibrarySource(opts: FixtureLibrarySourceOptions): LibrarySource {
  const scope = opts.scope ?? "Library";
  const hasGrant = opts.grants !== undefined ? createGrantChecker(opts.grants, opts.owner) : undefined;

  async function checkPlayback(): Promise<PlaybackAccessState> {
    if (opts.playbackDenied || (hasGrant && !hasGrant(AUDIO_OUTPUT_CAPABILITY))) {
      return playbackDeniedState("audio-output grant is not active");
    }
    return playbackGranted();
  }

  async function assertPlayback(trackId?: string): Promise<void> {
    const playback = await checkPlayback();
    if (playback.state === "playback-denied") {
      throw new LibrarySourceError("AUDIO_OUTPUT_PLAYBACK_DENIED", {
        detail: trackId ? `audio-output grant required to play ${trackId}` : playback.reason,
      });
    }
  }

  async function enumerate(): Promise<LibraryListingResult> {
    if (opts.libraryReadDenied || (hasGrant && !hasGrant(LIBRARY_READ_CAPABILITY))) {
      throw new LibrarySourceError("LIBRARY_READ_DENIED", {
        detail: "library-read grant is not active",
      });
    }
    const normalized = opts.entries.map(fixtureEntryToItem);
    const sorted = sortAlbumOrder(normalized);
    const totalTime = computeTotalTime(sorted);
    const playback = await checkPlayback();

    return {
      state: "granted",
      mode: "fixture",
      capability: LIBRARY_READ_CAPABILITY,
      platformCapability: MEDIA_LIBRARY_PLATFORM_CAPABILITY,
      items: sorted,
      totalTime,
      playback,
      cursor: {
        pageCount: 1,
        scannedRows: opts.entries.length,
        returnedItems: sorted.length,
        totalCount: opts.entries.length,
        empty: sorted.length === 0,
      },
    };
  }

  async function read(): Promise<LibraryReadOutcome> {
    try {
      const result = await enumerate();
      return { ok: true, ...result };
    } catch (err) {
      return toReadOutcome("fixture", err);
    }
  }

  return {
    descriptor: () => makeDescriptor(scope, "fixture"),
    enumerate,
    read,
    checkPlayback,
    assertPlayback,
  };
}
