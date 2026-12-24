// Platform seam for Ongaku's production LibrarySource (AWAI-4516 / Bot item 1293).
// Connects to the Android host bridge over Tauri IPC when available and returns null
// when absent so the production adapter fails closed with BRIDGE_UNAVAILABLE rather
// than faking tracks or falling back to fixture data.
import {
  createProductionLibrarySource,
  type AudioOutputBridgeStatus,
  type DeviceAudioBridge,
  type LibraryGrantInput,
  type LibrarySource,
  type MediaStoreCursorResponse,
} from "../../osdk/library-source.mts";

export {
  ALBUM_ORDER,
  ANDROID_MEDIA_STORE_PROJECTION,
  AUDIO_OUTPUT_CAPABILITY,
  AUDIO_PLAYBACK_PLATFORM_CAPABILITY,
  LIBRARY_READ_CAPABILITY,
  MEDIA_LIBRARY_PLATFORM_CAPABILITY,
  LibrarySourceError,
  computeTotalTime,
  createFixtureLibrarySource,
  createGrantChecker,
  createProductionLibrarySource,
  fixtureEntryToItem,
  isBridgeUnavailable,
  isLibraryReadDenied,
  isLibrarySourceError,
  isMalformedCursor,
  isPlaybackDenied,
  parseMediaStoreRow,
  resolveTrackSequence,
  sortAlbumOrder,
  sortableArtist,
  validateMediaStoreCursorPage,
  type AudioOutputBridgeStatus,
  type DeviceAudioBridge,
  type FixtureLibraryEntry,
  type FixtureLibrarySourceOptions,
  type GrantChecker,
  type LibraryCapability,
  type LibraryCursorSummary,
  type LibraryGrantInput,
  type LibraryGrantRecord,
  type LibraryItemAttributes,
  type LibraryListingItem,
  type LibraryListingResult,
  type LibraryReadOutcome,
  type LibrarySource,
  type LibrarySourceDescriptor,
  type LibrarySourceErrorCode,
  type LibrarySourceErrorState,
  type LibrarySourceMode,
  type LibraryTotalTime,
  type MediaStoreAudioRow,
  type MediaStoreCursorResponse,
  type MediaStoreQueryRequest,
  type PlaybackAccessState,
  type ProductionLibrarySourceOptions,
} from "../../osdk/library-source.mts";

export const TAURI_MEDIA_STORE_QUERY_CMD = "awai_media_store_query" as const;
export const TAURI_AUDIO_OUTPUT_CHECK_CMD = "awai_audio_output_status" as const;

type TauriCore = { invoke: (cmd: string, args?: Record<string, unknown>) => Promise<unknown> };

export function createTauriMediaStoreBridge(
  core: TauriCore | undefined = (globalThis as { __TAURI__?: { core?: TauriCore } }).__TAURI__?.core,
): DeviceAudioBridge | null {
  if (!core || typeof core.invoke !== "function") return null;
  return {
    kind: "android-mediastore",
    async queryMediaStore(request) {
      return (await core.invoke(TAURI_MEDIA_STORE_QUERY_CMD, {
        scope: request.scope,
        cursor: request.cursor,
        pageSize: request.pageSize,
        musicOnly: request.musicOnly,
        projection: request.projection,
      })) as MediaStoreCursorResponse;
    },
    async checkAudioOutput() {
      return (await core.invoke(TAURI_AUDIO_OUTPUT_CHECK_CMD)) as AudioOutputBridgeStatus;
    },
  };
}

export function createOngakuLibrarySource(opts: {
  readonly scope?: string;
  readonly bridge?: DeviceAudioBridge | null;
  readonly grants?: LibraryGrantInput;
  readonly owner?: string;
  readonly musicOnly?: boolean;
  readonly pageSize?: number;
  readonly maxPages?: number;
} = {}): LibrarySource {
  return createProductionLibrarySource({
    scope: opts.scope,
    bridge: opts.bridge === undefined ? createTauriMediaStoreBridge() : opts.bridge,
    grants: opts.grants,
    owner: opts.owner,
    musicOnly: opts.musicOnly,
    pageSize: opts.pageSize,
    maxPages: opts.maxPages,
  });
}
