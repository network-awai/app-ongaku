import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, it } from "node:test";
import { hasCapability, RULES, sequenceKey } from "./domain-rules.mts";
import {
  AUDIO_OUTPUT_CAPABILITY,
  AUDIO_PLAYBACK_PLATFORM_CAPABILITY,
  LIBRARY_READ_CAPABILITY,
  LibrarySourceError,
  MEDIA_LIBRARY_PLATFORM_CAPABILITY,
  computeTotalTime,
  createFixtureLibrarySource,
  createProductionLibrarySource,
  isBridgeUnavailable,
  isLibraryReadDenied,
  isLibrarySourceError,
  isMalformedCursor,
  isPlaybackDenied,
  resolveTrackSequence,
  sortableArtist,
  type AudioOutputBridgeStatus,
  type DeviceAudioBridge,
  type FixtureLibraryEntry,
  type MediaStoreCursorResponse,
  type MediaStoreQueryRequest,
} from "./library-source.mts";
import { createOntologyStore } from "./ontology-runtime.mts";

const ir = JSON.parse(readFileSync(join(import.meta.dirname, "ontology.json"), "utf8"));
const NOW = new Date("2026-12-24T12:00:00.000Z");

const kindOfBlue: FixtureLibraryEntry[] = [
  {
    path: "/m/kob-3",
    title: "Blue in Green",
    artist: "Miles Davis",
    album: "Kind of Blue",
    year: 1959,
    disc: 2,
    track: 1,
    duration: 337,
    size: 8388608,
  },
  {
    path: "/m/kob-1",
    title: "So What",
    artist: "Miles Davis",
    album: "Kind of Blue",
    year: 1959,
    disc: 1,
    track: 1,
    duration: 545,
    size: 13421772,
  },
  {
    path: "/m/kob-2",
    title: "Freddie Freeloader",
    artist: "Miles Davis",
    album: "Kind of Blue",
    year: 1959,
    disc: 1,
    track: 2,
    duration: 578,
    size: 14000000,
  },
];

const compilation: FixtureLibraryEntry[] = [
  {
    path: "/m/v-2",
    title: "Beta",
    artist: "Another",
    albumArtist: "Various Artists",
    album: "Now 1",
    compilation: true,
    disc: 1,
    track: 2,
    duration: 210,
  },
  {
    path: "/m/v-1",
    title: "Alpha",
    artist: "Someone",
    albumArtist: "Various Artists",
    album: "Now 1",
    compilation: true,
    disc: 1,
    track: 1,
    duration: 200,
  },
];

function makeStore() {
  return createOntologyStore(ir, RULES, { upsert: ["revoke-library-grant"] });
}

function grant(store: ReturnType<typeof makeStore>, grantId: string, capability: "library-read" | "audio-output", grantedTo = "watashi") {
  const res = store.execute(
    "grant-library-access",
    {
      grantId,
      capability,
      grantedTo,
      grantedBy: grantedTo,
      egressPermitted: false,
      executionMode: "VALIDATE_AND_EXECUTE",
      validationDigest: "test-digest",
      governanceStatus: "admitted",
      createdAt: NOW.toISOString(),
    },
    NOW,
  );
  assert.equal(res.ok, true);
}

function revoke(store: ReturnType<typeof makeStore>, grantId: string, capability: "library-read" | "audio-output", grantedTo = "watashi") {
  const res = store.execute(
    "revoke-library-grant",
    {
      grantId,
      capability,
      grantedTo,
      grantedBy: grantedTo,
      egressPermitted: false,
      executionMode: "VALIDATE_AND_EXECUTE",
      validationDigest: "test-digest",
      governanceStatus: "admitted",
      createdAt: NOW.toISOString(),
    },
    NOW,
  );
  assert.equal(res.ok, true);
}

function createScriptedBridge(
  pages: Record<string, MediaStoreCursorResponse | Error>,
  audioOutput: AudioOutputBridgeStatus | Error = { status: "granted" },
) {
  const requests: MediaStoreQueryRequest[] = [];
  const bridge: DeviceAudioBridge = {
    kind: "test",
    async queryMediaStore(request) {
      requests.push(request);
      const key = request.cursor ?? "__initial__";
      const response = pages[key];
      if (!response) throw new Error(`unexpected cursor: ${key}`);
      if (response instanceof Error) throw response;
      return response;
    },
    async checkAudioOutput() {
      if (audioOutput instanceof Error) throw audioOutput;
      return audioOutput;
    },
  };
  return { bridge, requests };
}

describe("LibrarySource fixture invariants", () => {
  it("preserves album order, disc/track sequence keys, compilations, and total time", async () => {
    const fixture = createFixtureLibrarySource({
      scope: "Fixture Library",
      entries: [...kindOfBlue, ...compilation],
    });
    const desc = fixture.descriptor();
    assert.equal(desc.mode, "fixture");
    assert.equal(desc.capability, LIBRARY_READ_CAPABILITY);
    assert.equal(desc.platformCapability, MEDIA_LIBRARY_PLATFORM_CAPABILITY);
    assert.equal(desc.playbackCapability, AUDIO_OUTPUT_CAPABILITY);
    assert.equal(desc.playbackPlatformCapability, AUDIO_PLAYBACK_PLATFORM_CAPABILITY);

    const result = await fixture.enumerate();
    assert.deepEqual(
      result.items.map((item) => item.label),
      ["So What", "Freddie Freeloader", "Blue in Green", "Alpha", "Beta"],
    );
    assert.deepEqual(
      result.items.slice(0, 3).map((item) => item.attributes.sequence),
      [1001, 1002, 2001],
    );
    assert.equal(result.items[3].attributes.artist, "Various Artists");
    assert.equal(result.items[3].attributes.trackArtist, "Someone");
    assert.equal(result.items[4].attributes.artist, "Various Artists");
    assert.equal(result.items[4].attributes.trackArtist, "Another");
    assert.deepEqual(result.totalTime, { seconds: 1870, known: 5, unknown: 0 });
  });

  it("handles sequenceKey rules and excludes unknown durations from total time", () => {
    assert.equal(sequenceKey(1, 1), 1001);
    assert.equal(sequenceKey(2, 1), 2001);
    assert.ok(sequenceKey(1, 12) < sequenceKey(2, 1));
    assert.deepEqual(resolveTrackSequence({ trackNumber: 5 }), { discNumber: 1, trackNumber: 5, sequence: 1005 });
    assert.deepEqual(resolveTrackSequence({ discNumber: 1 }), { discNumber: 1, trackNumber: undefined, sequence: undefined });
    assert.equal(sortableArtist({ artist: "Someone", isCompilation: true }), "Various Artists");
    assert.equal(sortableArtist({ artist: "<unknown>", albumArtist: "  " }), "");

    const untimed = computeTotalTime([
      { id: "a", kind: "track", label: "A", attributes: { title: "A", artist: "X", duration: 545 } },
      { id: "b", kind: "track", label: "B", attributes: { title: "B", artist: "X", duration: 578 } },
      { id: "c", kind: "track", label: "C", attributes: { title: "C", artist: "X", duration: 337 } },
      { id: "d", kind: "track", label: "D", attributes: { title: "D", artist: "X" } },
    ]);
    assert.deepEqual(untimed, { seconds: 1460, known: 3, unknown: 1 });
  });
});

describe("Production LibrarySource MediaStore adapter", () => {
  it("enumerates multi-page MediaStore rows preserving album order, sequence, compilation artist, and total time", async () => {
    const store = makeStore();
    grant(store, "g-read", "library-read");
    grant(store, "g-play", "audio-output");
    assert.equal(hasCapability(store.view, "watashi", "library-read"), true);
    assert.equal(hasCapability(store.view, "watashi", "audio-output"), true);

    const { bridge, requests } = createScriptedBridge({
      __initial__: {
        status: "ok",
        totalCount: 6,
        nextCursor: "page-2",
        rows: [
          {
            id: 103,
            contentUri: "content://media/external/audio/media/103",
            title: "Blue in Green",
            artist: "Miles Davis",
            album: "Kind of Blue",
            year: 1959,
            track: 2001,
            durationMs: 337000,
            sizeBytes: 8388608,
            mimeType: "audio/flac",
            isMusic: 1,
          },
          {
            id: 101,
            contentUri: "content://media/external/audio/media/101",
            title: "So What",
            artist: "Miles Davis",
            album: "Kind of Blue",
            year: 1959,
            track: 1001,
            durationMs: 545000,
            isMusic: 1,
          },
          {
            id: 999,
            contentUri: "content://media/external/audio/media/999",
            title: "Notification Chime",
            artist: "<unknown>",
            durationMs: 1200,
            isMusic: 0,
          },
        ],
      },
      "page-2": {
        status: "ok",
        totalCount: 6,
        nextCursor: null,
        rows: [
          {
            id: 102,
            contentUri: "content://media/external/audio/media/102",
            title: "Freddie Freeloader",
            artist: "Miles Davis",
            album: "Kind of Blue",
            year: 1959,
            discNumber: "1/2",
            trackNumber: "2/10",
            durationMs: 578000,
            isMusic: true,
          },
          {
            id: 201,
            contentUri: "content://media/external/audio/media/201",
            title: "Alpha",
            artist: "Guest One",
            albumArtist: "Various Artists",
            album: "Comp 1",
            cdTrackNumber: "1/2",
            discNumber: "1/1",
            durationMs: 0,
            isCompilation: 1,
            isMusic: 1,
          },
          {
            id: 112,
            contentUri: "content://media/external/audio/media/112",
            title: "Track Twelve",
            artist: "Miles Davis",
            album: "Kind of Blue",
            track: 1012,
            durationMs: null,
            isMusic: 1,
          },
        ],
      },
    });

    const source = createProductionLibrarySource({
      scope: "Device Audio",
      bridge,
      grants: store.view,
      owner: "watashi",
      pageSize: 3,
    });
    const result = await source.enumerate();
    assert.equal(requests.length, 2);
    assert.equal(requests[0].cursor, null);
    assert.equal(requests[1].cursor, "page-2");
    assert.equal(result.mode, "production");
    assert.equal(result.playback.state, "granted");
    assert.deepEqual(
      result.items.map((item) => item.label),
      ["So What", "Freddie Freeloader", "Track Twelve", "Blue in Green", "Alpha"],
    );
    assert.deepEqual(
      result.items.map((item) => item.attributes.sequence),
      [1001, 1002, 1012, 2001, 1001],
    );
    assert.equal(result.items[4].attributes.artist, "Various Artists");
    assert.equal(result.items[4].attributes.trackArtist, "Guest One");
    assert.deepEqual(result.totalTime, { seconds: 1460, known: 3, unknown: 2 });
    assert.deepEqual(result.cursor, {
      pageCount: 2,
      scannedRows: 6,
      returnedItems: 5,
      totalCount: 6,
      empty: false,
    });
    await source.assertPlayback("101");
  });

  it("keeps library-read denied strictly distinct from audio-output playback-denied", async () => {
    const store = makeStore();
    grant(store, "g-play", "audio-output");
    const { bridge, requests } = createScriptedBridge({
      __initial__: { status: "ok", rows: [], totalCount: 0 },
    });

    const source = createProductionLibrarySource({
      bridge,
      grants: store.view,
      owner: "watashi",
    });

    const outcome = await source.read();
    assert.equal(outcome.ok, false);
    if (!outcome.ok) {
      assert.equal(outcome.code, "LIBRARY_READ_DENIED");
      assert.equal(outcome.capability, "library-read");
      assert.equal(outcome.state, "denied");
      assert.equal(isLibraryReadDenied(outcome), true);
      assert.equal(isLibraryReadDenied(outcome.error), true);
      assert.equal(isPlaybackDenied(outcome), false);
      assert.equal(isPlaybackDenied(outcome.error), false);
    }
    assert.equal(requests.length, 0, "bridge must not be queried when OSDK denies library-read");
    const playback = await source.checkPlayback();
    assert.equal(playback.state, "granted");

    // Revoking library-read also denies read again.
    grant(store, "g-read", "library-read");
    revoke(store, "g-read", "library-read");
    await assert.rejects(() => source.enumerate(), (err) => isLibrarySourceError(err) && isLibraryReadDenied(err) && !isPlaybackDenied(err));

    // Platform denial response and thrown SecurityException also map to LIBRARY_READ_DENIED.
    const deniedBridge = createScriptedBridge({
      __initial__: { status: "denied", permission: "READ_MEDIA_AUDIO", reason: "user denied" },
    }).bridge;
    const platformDenied = createProductionLibrarySource({ bridge: deniedBridge });
    const platformOutcome = await platformDenied.read();
    assert.equal(platformOutcome.ok, false);
    if (!platformOutcome.ok) {
      assert.equal(isLibraryReadDenied(platformOutcome), true);
      assert.equal(isPlaybackDenied(platformOutcome), false);
    }

    const throwingBridge = createScriptedBridge({
      __initial__: new Error("SecurityException: permission denied"),
    }).bridge;
    const thrownOutcome = await createProductionLibrarySource({ bridge: throwingBridge }).read();
    assert.equal(thrownOutcome.ok, false);
    if (!thrownOutcome.ok) {
      assert.equal(thrownOutcome.code, "LIBRARY_READ_DENIED");
    }
  });

  it("keeps audio-output playback-denied strictly distinct while leaving all tracks visible in album order", async () => {
    const store = makeStore();
    grant(store, "g-read", "library-read");
    const { bridge } = createScriptedBridge({
      __initial__: {
        status: "ok",
        totalCount: 2,
        rows: [
          {
            id: "t2",
            contentUri: "content://media/external/audio/media/2",
            title: "Freddie Freeloader",
            artist: "Miles Davis",
            album: "Kind of Blue",
            track: 1002,
            durationMs: 578000,
          },
          {
            id: "t1",
            contentUri: "content://media/external/audio/media/1",
            title: "So What",
            artist: "Miles Davis",
            album: "Kind of Blue",
            track: 1001,
            durationMs: 545000,
          },
        ],
      },
    });

    const source = createProductionLibrarySource({
      bridge,
      grants: store.view,
      owner: "watashi",
    });

    const result = await source.enumerate();
    assert.equal(result.state, "granted");
    assert.deepEqual(result.items.map((item) => item.label), ["So What", "Freddie Freeloader"]);
    assert.deepEqual(result.totalTime, { seconds: 1123, known: 2, unknown: 0 });
    assert.equal(result.playback.state, "playback-denied");
    assert.equal(result.playback.capability, "audio-output");
    assert.equal(result.playback.playable, false);
    assert.equal(isPlaybackDenied(result), true);
    assert.equal(isPlaybackDenied(result.playback), true);
    assert.equal(isLibraryReadDenied(result), false);
    assert.equal(isLibraryReadDenied(result.playback), false);

    await assert.rejects(
      () => source.assertPlayback("t1"),
      (err) => isLibrarySourceError(err) && err.code === "AUDIO_OUTPUT_PLAYBACK_DENIED" && isPlaybackDenied(err) && !isLibraryReadDenied(err),
    );

    // Confirm OSDK action rule independently rejects playback without audio-output grant.
    const playbackAttempt = store.execute(
      "start-playback-session",
      {
        sessionId: "sess-1",
        state: "playing",
        currentTrackId: "t1",
        startedAt: NOW.toISOString(),
        egressPermitted: false,
        executionMode: "VALIDATE_AND_EXECUTE",
        validationDigest: "test-digest",
        governanceStatus: "admitted",
        createdAt: NOW.toISOString(),
      },
      NOW,
    );
    assert.deepEqual(playbackAttempt, { ok: false, code: "AUDIO_OUTPUT_NOT_GRANTED" });

    // Platform checkAudioOutput denial also keeps listing visible and marks playback-denied.
    const platformDeniedBridge = createScriptedBridge(
      {
        __initial__: {
          status: "ok",
          totalCount: 1,
          rows: [{ id: "t1", title: "So What", artist: "Miles Davis", track: 1001, durationMs: 545000 }],
        },
      },
      { status: "denied", reason: "audio focus denied" },
    ).bridge;
    const platformResult = await createProductionLibrarySource({ bridge: platformDeniedBridge }).enumerate();
    assert.equal(platformResult.items.length, 1);
    assert.equal(isPlaybackDenied(platformResult), true);
    assert.equal(isLibraryReadDenied(platformResult), false);

    // Revoking an active audio-output grant transitions back to playback-denied.
    grant(store, "g-play", "audio-output");
    assert.equal((await source.checkPlayback()).state, "granted");
    revoke(store, "g-play", "audio-output");
    assert.equal((await source.checkPlayback()).state, "playback-denied");
  });

  it("fails closed with BRIDGE_UNAVAILABLE when platform bridge is absent or unavailable", async () => {
    for (const bridge of [null, undefined] as const) {
      const source = createProductionLibrarySource({ bridge });
      const outcome = await source.read();
      assert.equal(outcome.ok, false);
      if (!outcome.ok) {
        assert.equal(outcome.code, "BRIDGE_UNAVAILABLE");
        assert.equal(isBridgeUnavailable(outcome), true);
        assert.equal(isBridgeUnavailable(outcome.error), true);
        assert.equal(isLibraryReadDenied(outcome), false);
        assert.equal(isPlaybackDenied(outcome), false);
      }
      await assert.rejects(() => source.assertPlayback("t1"), (err) => isBridgeUnavailable(err));
    }

    const hostMissingBridge = createScriptedBridge({
      __initial__: new Error("no-host: MediaStore bridge unavailable"),
    }).bridge;
    const outcome = await createProductionLibrarySource({ bridge: hostMissingBridge }).read();
    assert.equal(outcome.ok, false);
    if (!outcome.ok) {
      assert.equal(outcome.code, "BRIDGE_UNAVAILABLE");
    }
  });

  it("accepts valid empty cursor and all-non-music cursor without fabricating tracks", async () => {
    const emptyBridge = createScriptedBridge({
      __initial__: { status: "ok", rows: [], totalCount: 0, nextCursor: null },
    }).bridge;
    const emptyResult = await createProductionLibrarySource({ bridge: emptyBridge }).enumerate();
    assert.equal(emptyResult.items.length, 0);
    assert.deepEqual(emptyResult.totalTime, { seconds: 0, known: 0, unknown: 0 });
    assert.deepEqual(emptyResult.cursor, {
      pageCount: 1,
      scannedRows: 0,
      returnedItems: 0,
      totalCount: 0,
      empty: true,
    });

    const nonMusicBridge = createScriptedBridge({
      __initial__: {
        status: "ok",
        rows: [{ id: "ring-1", title: "Alarm", isMusic: 0 }],
        totalCount: 1,
      },
    }).bridge;
    const filteredResult = await createProductionLibrarySource({ bridge: nonMusicBridge }).enumerate();
    assert.equal(filteredResult.items.length, 0);
    assert.equal(filteredResult.cursor.scannedRows, 1);
    assert.equal(filteredResult.cursor.returnedItems, 0);
    assert.equal(filteredResult.cursor.empty, true);
  });

  it("fails closed with MALFORMED_CURSOR for corrupt, cyclic, duplicate, out-of-range, or remote rows", async () => {
    const malformedCases: Array<{ name: string; pages: Record<string, MediaStoreCursorResponse | Error>; maxPages?: number }> = [
      { name: "null response", pages: { __initial__: null as unknown as MediaStoreCursorResponse } },
      { name: "array response", pages: { __initial__: [] as unknown as MediaStoreCursorResponse } },
      { name: "unknown status", pages: { __initial__: { status: "maybe", rows: [] } as unknown as MediaStoreCursorResponse } },
      { name: "non-array rows", pages: { __initial__: { status: "ok", rows: "nope" } as unknown as MediaStoreCursorResponse } },
      { name: "negative totalCount", pages: { __initial__: { status: "ok", rows: [], totalCount: -1 } } },
      { name: "float totalCount", pages: { __initial__: { status: "ok", rows: [], totalCount: 1.5 } } },
      { name: "totalCount smaller than rows", pages: { __initial__: { status: "ok", rows: [{ id: "1" }, { id: "2" }], totalCount: 1 } } },
      { name: "totalCount mismatch at end", pages: { __initial__: { status: "ok", rows: [{ id: "1" }], totalCount: 3 } } },
      { name: "empty nextCursor", pages: { __initial__: { status: "ok", rows: [{ id: "1" }], nextCursor: "   " } } },
      { name: "nextCursor with empty rows", pages: { __initial__: { status: "ok", rows: [], nextCursor: "p2" } } },
      {
        name: "cyclic cursor",
        pages: {
          __initial__: { status: "ok", rows: [{ id: "1" }], nextCursor: "p2" },
          p2: { status: "ok", rows: [{ id: "2" }], nextCursor: "p2" },
        },
      },
      {
        name: "exceeds maxPages",
        maxPages: 1,
        pages: {
          __initial__: { status: "ok", rows: [{ id: "1" }], nextCursor: "p2" },
          p2: { status: "ok", rows: [{ id: "2" }] },
        },
      },
      {
        name: "duplicate track id",
        pages: {
          __initial__: { status: "ok", rows: [{ id: "dup", title: "A" }, { id: "dup", title: "B" }] },
        },
      },
      { name: "missing row id", pages: { __initial__: { status: "ok", rows: [{ title: "No ID" }] } } },
      { name: "negative durationMs", pages: { __initial__: { status: "ok", rows: [{ id: "1", durationMs: -5 }] } } },
      { name: "string durationMs", pages: { __initial__: { status: "ok", rows: [{ id: "1", durationMs: "3000" }] } } },
      { name: "NaN durationMs", pages: { __initial__: { status: "ok", rows: [{ id: "1", durationMs: Number.NaN }] } } },
      { name: "packed track with zero track component", pages: { __initial__: { status: "ok", rows: [{ id: "1", track: 2000 }] } } },
      { name: "conflicting discNumber and packed track", pages: { __initial__: { status: "ok", rows: [{ id: "1", discNumber: 1, track: 2001 }] } } },
      { name: "out-of-range discNumber", pages: { __initial__: { status: "ok", rows: [{ id: "1", discNumber: 100, trackNumber: 1 }] } } },
      { name: "remote https contentUri", pages: { __initial__: { status: "ok", rows: [{ id: "1", contentUri: "https://example.com/a.mp3" }] } } },
      { name: "non-content contentUri", pages: { __initial__: { status: "ok", rows: [{ id: "1", contentUri: "file:///sdcard/a.mp3" }] } } },
    ];

    for (const tc of malformedCases) {
      const { bridge } = createScriptedBridge(tc.pages);
      const source = createProductionLibrarySource({ bridge, maxPages: tc.maxPages });
      const outcome = await source.read();
      assert.equal(outcome.ok, false, `expected failure for ${tc.name}`);
      if (!outcome.ok) {
        assert.equal(outcome.code, "MALFORMED_CURSOR", `wrong code for ${tc.name}: ${outcome.code}`);
        assert.equal(isMalformedCursor(outcome), true, `predicate failed for ${tc.name}`);
        assert.equal(isLibraryReadDenied(outcome), false);
        assert.equal(isPlaybackDenied(outcome), false);
        assert.equal(isBridgeUnavailable(outcome), false);
      }
      assert.equal(errMatchesMalformed(await source.read()), true, tc.name);
    }
  });
});

function errMatchesMalformed(outcome: Awaited<ReturnType<ReturnType<typeof createProductionLibrarySource>["read"]>>): boolean {
  return !outcome.ok && outcome.error instanceof LibrarySourceError && outcome.error.code === "MALFORMED_CURSOR";
}
