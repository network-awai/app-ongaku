import { useMemo, useState } from "react";
import type { Osdk } from "@osdk/client";
import { useOsdkObjects } from "@osdk/react";
import { ActionButton, Dialog, SkeletonBar } from "@osdk/react-components/primitives";
import {
  Button,
  Card,
  Container,
  Field,
  Heading,
  Navigation,
  SearchField,
  Stack,
  Status,
} from "@awai/ui/react";
import {
  Album,
  Artist,
  LibraryGrant,
  PlaybackSession,
  Playlist,
  Track,
  catalogAlbum,
  createPlaylist,
  grantLibraryAccess,
  registerArtist,
  revokeLibraryGrant,
  startPlaybackSession,
} from "@ongaku/osdk";
import { newId, nowIso, useAction, useAwai } from "./awai-osdk/osdk.js";
import { publishThroughCanonicalConsent } from "./consent.js";
import { describeError } from "./errors.js";
import { createOngakuLibrarySource, type LibraryReadOutcome, type LibrarySource, type LibraryTotalTime } from "./library-source.js";

export type ScreenState = "loading" | "empty" | "denied" | "error" | "stale" | "unknown";
export interface OngakuScreenProps {
  forcedState?: ScreenState;
  librarySource?: LibrarySource;
}

type PlaylistObj = Osdk.Instance<Playlist>;
type TrackObj = Osdk.Instance<Track>;

const STATE_COPY: Record<ScreenState, { title: string; detail: string }> = {
  loading: { title: "音楽を読み込んでいます。", detail: "読み込みが終わるまで、値は表示しません。" },
  empty: { title: "音楽はまだありません。", detail: "アーティストやプレイリストを追加すると、ここに表示されます。" },
  denied: { title: "音楽を表示できません。", detail: "この端末では、音楽ライブラリを見る許可がありません。" },
  error: { title: "音楽を読み込めませんでした。", detail: "読み込みをやり直してください。" },
  stale: { title: "音楽が古い可能性があります。", detail: "読み込み済みの内容は残していますが、最新とは確認できません。" },
  unknown: { title: "音楽の状態を確認できません。", detail: "値が未確認のため、件数や内容を表示しません。" },
};

function stateFromError(error: unknown): ScreenState {
  const value = error as { status?: number; code?: string } | null;
  if (value?.status === 401 || value?.status === 403 || value?.code === "PERMISSION_DENIED" || value?.code === "DENIED") return "denied";
  if (value?.status === 503 || value?.status === 504 || value?.code === "STALE") return "stale";
  if (value?.status === 502 || value?.code === "UNKNOWN") return "unknown";
  return "error";
}

const actionMeta = {
  egressPermitted: false,
  executionMode: "VALIDATE_ONLY",
  validationDigest: "pending-validation",
  governanceStatus: "recorded",
};

function trackDuration(ms: number | undefined): string {
  if (ms === undefined) return "--:--";
  const seconds = Math.round(ms / 1000);
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
}

function formatTotalTime(total: LibraryTotalTime): string {
  const wholeSeconds = Math.round(total.seconds);
  const minutes = Math.floor(wholeSeconds / 60);
  const seconds = String(wholeSeconds % 60).padStart(2, "0");
  if (total.unknown > 0) {
    return `合計 ${minutes}:${seconds}（判明 ${total.known} 曲 / 未確認 ${total.unknown} 曲は含めません）`;
  }
  return `合計 ${minutes}:${seconds}（${total.known} 曲）`;
}

export function OngakuScreen({ forcedState, librarySource }: OngakuScreenProps) {
  if (forcedState) return <OngakuStateView state={forcedState} />;
  return <OngakuWorkspace librarySource={librarySource} />;
}

const NEW_PLAYLIST = "新しいプレイリスト";
const visibilityText = (visibility: unknown): string => visibility === "public" ? "公開" : visibility === "unlisted" ? "リンクを知っている人だけ" : "非公開";

function OngakuStateView({ state }: { state: ScreenState }) {
  const copy = STATE_COPY[state];
  return (
    <Container className="ongaku-shell" data-state={state}>
      <Stack>
        <Heading level={1}>音楽</Heading>
        <Card>
          <Heading level={2}>{copy.title}</Heading>
          <p>{copy.detail}</p>
          {state === "loading" ? <SkeletonBar width="72%" height={16} /> : null}
          {state === "error" ? <Button onClick={() => window.location.reload()}>再読み込み</Button> : null}
          {state === "empty" ? <Button onClick={() => window.location.reload()}>最初のプレイリストを作る</Button> : null}
        </Card>
      </Stack>
    </Container>
  );
}

function DeviceLibraryCard({
  outcome,
  loading,
  onLoad,
}: {
  outcome: LibraryReadOutcome | null;
  loading: boolean;
  onLoad: () => void;
}) {
  return (
    <Card className="ongaku-device-library">
      <div data-library-state={outcome?.state ?? "idle"} data-library-code={outcome && !outcome.ok ? outcome.code : undefined}>
        <Heading level={2}>端末の音楽ライブラリ</Heading>
        <div className="ongaku-toolbar">
          <Button variant="tonal" onClick={onLoad} disabled={loading}>端末のライブラリを読み込む</Button>
        </div>
        {outcome && !outcome.ok ? (
          <>
            <p>{describeError(outcome.code)}</p>
          </>
        ) : null}
        {outcome && outcome.ok ? (
          <>
            <p>{formatTotalTime(outcome.totalTime)}</p>
            {outcome.playback.state === "playback-denied" ? (
              <p data-playback-state="playback-denied">{describeError("AUDIO_OUTPUT_PLAYBACK_DENIED")}</p>
            ) : (
              <p data-playback-state="granted">音を出す許可があります。</p>
            )}
            {outcome.items.length === 0 ? (
              <p>端末に音楽は見つかりませんでした。</p>
            ) : (
              <ul className="ongaku-list-items">
                {outcome.items.map((item) => (
                  <li key={item.id} data-sequence={item.attributes.sequence ?? ""}>
                    <strong>{item.attributes.title}</strong>
                    <span>{item.attributes.artist}</span>
                    {item.attributes.album ? <span>{item.attributes.album}</span> : null}
                    <span>{trackDuration(item.attributes.duration !== undefined ? item.attributes.duration * 1000 : undefined)}</span>
                  </li>
                ))}
              </ul>
            )}
          </>
        ) : null}
      </div>
    </Card>
  );
}

function OngakuWorkspace({ librarySource }: { librarySource?: LibrarySource }) {
  const { engine, me } = useAwai();
  const [query, setQuery] = useState("");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [playlistName, setPlaylistName] = useState(NEW_PLAYLIST);
  const [libraryOutcome, setLibraryOutcome] = useState<LibraryReadOutcome | null>(null);
  const [libraryLoading, setLibraryLoading] = useState(false);
  const artists = useOsdkObjects(Artist, { pageSize: 200 });
  const albums = useOsdkObjects(Album, { pageSize: 200 });
  const tracks = useOsdkObjects(Track, { pageSize: 200 });
  const playlists = useOsdkObjects(Playlist, { pageSize: 200 });
  const grants = useOsdkObjects(LibraryGrant, { pageSize: 100 });
  const sessions = useOsdkObjects(PlaybackSession, { pageSize: 100 });
  const loading = [artists, albums, tracks, playlists, grants, sessions].some((item) => item.isLoading);
  const error = [artists, albums, tracks, playlists, grants, sessions].find((item) => item.error)?.error;
  const allEmpty = [artists, albums, tracks, playlists, grants, sessions].every((item) => (item.data ?? []).length === 0);
  const state: ScreenState | "ready" = loading ? "loading" : error ? stateFromError(error) : allEmpty ? "empty" : "ready";
  const needle = query.trim().toLowerCase();
  const visiblePlaylists = useMemo(
    () => (playlists.data ?? []).filter((playlist) => !needle || String(playlist.name ?? "").toLowerCase().includes(needle)),
    [playlists.data, needle],
  );
  const selected = visiblePlaylists.find((playlist) => playlist.playlistId === selectedId) ?? visiblePlaylists[0];
  const create = useAction(createPlaylist);
  const artistCreate = useAction(registerArtist);
  const albumCreate = useAction(catalogAlbum);
  const grant = useAction(grantLibraryAccess);
  const revoke = useAction(revokeLibraryGrant);
  const play = useAction(startPlaybackSession);
  const canRead = (grants.data ?? []).some((item) => item.capability === "library-read" && item.isActive === true);
  const canPlay = (grants.data ?? []).some((item) => item.capability === "audio-output" && item.isActive === true);
  const visibleTracks = (tracks.data ?? []).filter((track) => !needle || String(track.title ?? "").toLowerCase().includes(needle));
  const [notice, setNotice] = useState("");

  async function loadDeviceLibrary() {
    setLibraryLoading(true);
    try {
      const source = librarySource ?? createOngakuLibrarySource({ grants: engine.view, owner: me });
      setLibraryOutcome(await source.read());
    } finally {
      setLibraryLoading(false);
    }
  }

  async function createPlaylistAction() {
    const playlistId = newId("playlist");
    const ok = await create.run({ ...actionMeta, playlistId, name: playlistName.trim(), visibility: "private", trackCount: 0, createdAt: nowIso() }, "プレイリストを作りました。");
    if (ok) { setSelectedId(playlistId); setCreating(false); setPlaylistName(NEW_PLAYLIST); }
  }

  async function addArtist() {
    const ok = await artistCreate.run({ ...actionMeta, artistId: newId("artist"), name: "新しいアーティスト", sortName: "新しいアーティスト", statusLabel: "active", createdAt: nowIso() }, "アーティストを登録しました。");
    if (!ok) setNotice("アーティストを登録できませんでした。");
  }

  async function addAlbum() {
    const artistId = (artists.data ?? [])[0]?.artistId;
    if (!artistId) return setNotice("先にアーティストを登録してください。");
    const ok = await albumCreate.run({ ...actionMeta, albumId: newId("album"), artistId, title: "新しいアルバム", kind: "album", releaseYear: new Date().getFullYear(), totalTracks: 0, createdAt: nowIso() }, "アルバムを登録しました。");
    if (!ok) setNotice("アルバムを登録できませんでした。");
  }

  async function grantCapability(capability: "library-read" | "audio-output") {
    await grant.run({ ...actionMeta, grantId: newId("grant"), capability, grantedTo: me, grantedBy: me, isActive: true, createdAt: nowIso() }, `${capability === "library-read" ? "ライブラリを読む" : "音を出す"}許可しました。`);
  }

  async function revokeCapability(grantId: string, capability: string) {
    await revoke.run({ ...actionMeta, grantId, capability, grantedTo: me, grantedBy: me, isActive: false, createdAt: nowIso(), updatedAt: nowIso() }, "許可を取り消しました。");
  }

  async function playTrack(track: TrackObj) {
    const now = nowIso();
    await play.run({ ...actionMeta, sessionId: newId("session"), state: "playing", currentTrackId: track.trackId, startedAt: now, createdAt: now, totalPlayCount: 1 }, `「${track.title ?? "曲"}」を再生しています。`);
  }

  async function publishPlaylist(playlist: PlaylistObj) {
    const result = await publishThroughCanonicalConsent(playlist.playlistId, "public", async () => {
      setNotice(`「${playlist.name ?? "プレイリスト"}」の公開範囲を確認しました。`);
      return { ok: true };
    });
    if (!result) setNotice("公開を中止しました。");
  }

  if (state === "empty") {
    return (
      <Container className="ongaku-shell awai-native-host" data-state="empty">
        <Stack>
          <Heading level={1}>音楽</Heading>
          <Card>
            <Heading level={2}>音楽はまだありません。</Heading>
            <p>最初のアーティストやプレイリストを追加すると、ここに表示されます。</p>
            <ActionButton variant="primary" onClick={() => void createPlaylistAction()} disabled={create.isPending}>新しいプレイリストを作る</ActionButton>
          </Card>
          <DeviceLibraryCard outcome={libraryOutcome} loading={libraryLoading} onLoad={() => void loadDeviceLibrary()} />
        </Stack>
      </Container>
    );
  }
  if (state === "denied" || state === "error") return <OngakuStateView state={state} />;

  return (
    <Container className="ongaku-shell awai-native-host" data-state={state}>
      <Stack>
        <Heading level={1}>音楽</Heading>
        {state === "loading" ? <Status>読み込んでいます。</Status> : null}
        {state === "unknown" || state === "stale" ? (
          <Card>
            <p>{state === "stale" ? "読み込み済みの内容は古い可能性があります。" : "値が未確認のため、件数や内容を表示しません。"}</p>
            <Button onClick={() => { void artists.refetch(); void albums.refetch(); void tracks.refetch(); void playlists.refetch(); void grants.refetch(); }}>再読み込み</Button>
          </Card>
        ) : null}
        <SearchField id="ongaku-search" label="音楽を検索" value={query} onInputChange={(event) => setQuery(event.target.value)} />
        <div className="ongaku-toolbar">
          <ActionButton variant="primary" onClick={() => setCreating(true)} disabled={create.isPending}>新しいプレイリストを作る</ActionButton>
          <Button variant="text" onClick={() => void addArtist()} disabled={artistCreate.isPending}>アーティストを登録</Button>
          <Button variant="text" onClick={() => void addAlbum()} disabled={albumCreate.isPending}>アルバムを登録</Button>
          <Button variant="text" onClick={() => void artists.refetch()}>再読み込み</Button>
        </div>
        <Card>
          <Heading level={2}>ライブラリの許可</Heading>
          <div className="ongaku-toolbar">
            <Button variant={canRead ? "tonal" : "primary"} onClick={() => void grantCapability("library-read")}>ライブラリを読む</Button>
            <Button variant={canPlay ? "tonal" : "primary"} onClick={() => void grantCapability("audio-output")}>音を出す</Button>
          </div>
          {(grants.data ?? []).filter((item) => item.isActive === true).map((item) => (
            <Button key={item.grantId} variant="text" onClick={() => void revokeCapability(item.grantId, String(item.capability ?? "library-read"))}>許可を取り消す</Button>
          ))}
        </Card>
        <DeviceLibraryCard outcome={libraryOutcome} loading={libraryLoading} onLoad={() => void loadDeviceLibrary()} />
        <div className="ongaku-layout">
          <Card className="ongaku-list">
            <Heading level={2}>プレイリスト</Heading>
            {visiblePlaylists.length === 0 ? <p>見つかりませんでした。</p> : null}
            <ul className="ongaku-list-items">
              {visiblePlaylists.map((playlist) => (
                <li key={playlist.playlistId}>
                  <button type="button" className="ongaku-list-row" aria-current={playlist.playlistId === selected?.playlistId ? "page" : undefined} onClick={() => setSelectedId(playlist.playlistId)}>
                    <strong>{playlist.name}</strong><span>{visibilityText(playlist.visibility)}</span>
                  </button>
                </li>
              ))}
            </ul>
            <Heading level={2}>曲</Heading>
            <ul className="ongaku-list-items">
              {visibleTracks.map((track) => (
                <li key={track.trackId}>
                  <button type="button" className="ongaku-list-row" aria-label={`「${track.title ?? "曲"}」を再生`} onClick={() => void playTrack(track)}>
                    <strong>{track.title ?? "曲"}</strong><span>{trackDuration(track.durationSeconds ? track.durationSeconds * 1000 : undefined)}</span>
                  </button>
                </li>
              ))}
            </ul>
          </Card>
          <Card className="ongaku-detail">
            <Heading level={2}>詳細</Heading>
            {selected ? (
              <>
                <p>{selected.name}</p>
                <p>{visibilityText(selected.visibility)}</p>
                <div className="ongaku-toolbar">
                  <Button variant="tonal" onClick={() => void publishPlaylist(selected)}>公開</Button>
                </div>
              </>
            ) : <p>一覧からプレイリストを選んでください。</p>}
            {notice ? <Status>{notice}</Status> : null}
            <p className="awai-caption">曲の再生状態はこの端末の OSDK に記録します。音声の出力は Awai の音声ホストが担当します。</p>
          </Card>
        </div>
      </Stack>
      <Dialog isOpen={creating} onOpenChange={setCreating} title="新しいプレイリスト" footer={<Button onClick={() => setCreating(false)}>閉じる</Button>}>
        <Field id="ongaku-new-playlist" label="プレイリスト名">
          {(attributes) => <input {...attributes} value={playlistName} maxLength={120} onFocus={(event) => event.target.select()} onChange={(event) => setPlaylistName(event.target.value)} />}
        </Field>
        <ActionButton variant="primary" onClick={() => void createPlaylistAction()} disabled={create.isPending || !playlistName.trim()}>作る</ActionButton>
      </Dialog>
      <Navigation label="音楽の画面" current="library" items={[{ id: "library", label: "ライブラリ", href: "#library" }]} />
    </Container>
  );
}
