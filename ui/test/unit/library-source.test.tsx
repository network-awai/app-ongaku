import { cleanup, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  TAURI_AUDIO_OUTPUT_CHECK_CMD,
  TAURI_MEDIA_STORE_QUERY_CMD,
  createOngakuLibrarySource,
  createTauriMediaStoreBridge,
  isBridgeUnavailable,
  isLibraryReadDenied,
  isMalformedCursor,
  isPlaybackDenied,
} from "../../src/library-source.js";
import { renderOngaku } from "./helpers.js";
import { App } from "../../src/App.js";
import { render } from "@testing-library/react";
import { createTestHost } from "../../src/awai-osdk/host.js";
import { createOngakuEngine, ME } from "../../src/runtime.js";
import { memoryStorage } from "./helpers.js";
import type { LibrarySource } from "../../src/library-source.js";

afterEach(cleanup);

function renderWithLibrarySource(librarySource: LibrarySource) {
  const storage = memoryStorage();
  const engine = createOngakuEngine({ storage });
  const host = createTestHost();
  const client = engine.createClient();
  const utils = render(<App client={client} engine={engine} host={host} me={ME} librarySource={librarySource} />);
  return { ...utils, client, engine, host, storage };
}

describe("UI LibrarySource seam", () => {
  it("returns null bridge when Tauri core is absent and fails closed with BRIDGE_UNAVAILABLE", async () => {
    expect(createTauriMediaStoreBridge(undefined)).toBeNull();
    const source = createOngakuLibrarySource({ bridge: createTauriMediaStoreBridge(undefined) });
    const outcome = await source.read();
    expect(outcome.ok).toBe(false);
    expect(isBridgeUnavailable(outcome)).toBe(true);
    expect(isLibraryReadDenied(outcome)).toBe(false);
    expect(isPlaybackDenied(outcome)).toBe(false);
  });

  it("bridges MediaStore query and audio output check over Tauri IPC preserving album order", async () => {
    const invoke = vi.fn(async (cmd: string) => {
      if (cmd === TAURI_MEDIA_STORE_QUERY_CMD) {
        return {
          status: "ok",
          totalCount: 2,
          nextCursor: null,
          rows: [
            {
              id: 2,
              contentUri: "content://media/external/audio/media/2",
              title: "Blue in Green",
              artist: "Miles Davis",
              album: "Kind of Blue",
              track: 2001,
              durationMs: 337000,
              isMusic: 1,
            },
            {
              id: 1,
              contentUri: "content://media/external/audio/media/1",
              title: "So What",
              artist: "Miles Davis",
              album: "Kind of Blue",
              track: 1001,
              durationMs: 545000,
              isMusic: 1,
            },
          ],
        };
      }
      if (cmd === TAURI_AUDIO_OUTPUT_CHECK_CMD) {
        return { status: "denied", reason: "output-denied" };
      }
      throw new Error(`unexpected cmd: ${cmd}`);
    });

    const bridge = createTauriMediaStoreBridge({ invoke });
    expect(bridge).not.toBeNull();
    const source = createOngakuLibrarySource({ bridge });
    const outcome = await source.read();
    expect(outcome.ok).toBe(true);
    if (outcome.ok) {
      expect(outcome.items.map((item) => item.label)).toEqual(["So What", "Blue in Green"]);
      expect(outcome.items.map((item) => item.attributes.sequence)).toEqual([1001, 2001]);
      expect(outcome.totalTime).toEqual({ seconds: 882, known: 2, unknown: 0 });
      expect(outcome.playback.state).toBe("playback-denied");
      expect(isPlaybackDenied(outcome)).toBe(true);
      expect(isLibraryReadDenied(outcome)).toBe(false);
    }
    expect(invoke).toHaveBeenCalledWith(TAURI_MEDIA_STORE_QUERY_CMD, expect.objectContaining({ musicOnly: true, cursor: null }));
    expect(invoke).toHaveBeenCalledWith(TAURI_AUDIO_OUTPUT_CHECK_CMD);
  });

  it("renders granted album-ordered tracks distinctly when audio-output is playback-denied", async () => {
    const source = createOngakuLibrarySource({
      bridge: {
        kind: "test",
        async queryMediaStore() {
          return {
            status: "ok",
            totalCount: 2,
            rows: [
              { id: "2", title: "Freddie Freeloader", artist: "Miles Davis", album: "Kind of Blue", track: 1002, durationMs: 578000 },
              { id: "1", title: "So What", artist: "Miles Davis", album: "Kind of Blue", track: 1001, durationMs: 545000 },
            ],
          };
        },
        async checkAudioOutput() {
          return { status: "denied", reason: "no-output" };
        },
      },
    });
    const readSpy = vi.spyOn(source, "read");
    const user = userEvent.setup();
    renderWithLibrarySource(source);
    await screen.findByText("音楽はまだありません。");
    await user.click(screen.getByRole("button", { name: "端末のライブラリを読み込む" }));
    expect(readSpy).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(document.querySelector("[data-playback-state=playback-denied]")).not.toBeNull());
    expect(screen.getByText("So What")).toBeInTheDocument();
    expect(screen.getByText("Freddie Freeloader")).toBeInTheDocument();
    const listItems = document.querySelectorAll(".ongaku-device-library li");
    expect(Array.from(listItems).map((el) => el.getAttribute("data-sequence"))).toEqual(["1001", "1002"]);
  });

  it("renders zero tracks on library-read denied, missing bridge, malformed cursor, and valid empty cursor", async () => {
    const cases: Array<{ name: string; source: LibrarySource; expectedState: string; expectedText: string }> = [
      {
        name: "library-read denied",
        source: createOngakuLibrarySource({
          bridge: {
            kind: "test",
            async queryMediaStore() {
              return { status: "denied", permission: "READ_MEDIA_AUDIO", reason: "denied" };
            },
          },
        }),
        expectedState: "denied",
        expectedText: "LIBRARY_READ_DENIED",
      },
      {
        name: "missing bridge",
        source: createOngakuLibrarySource({ bridge: null }),
        expectedState: "bridge-unavailable",
        expectedText: "BRIDGE_UNAVAILABLE",
      },
      {
        name: "malformed cursor",
        source: createOngakuLibrarySource({
          bridge: {
            kind: "test",
            async queryMediaStore() {
              return { status: "ok", rows: "invalid" } as never;
            },
          },
        }),
        expectedState: "malformed-cursor",
        expectedText: "MALFORMED_CURSOR",
      },
      {
        name: "valid empty cursor",
        source: createOngakuLibrarySource({
          bridge: {
            kind: "test",
            async queryMediaStore() {
              return { status: "ok", rows: [], totalCount: 0 };
            },
          },
        }),
        expectedState: "granted",
        expectedText: "端末に音楽は見つかりませんでした。",
      },
    ];

    for (const tc of cases) {
      cleanup();
      const user = userEvent.setup();
      renderWithLibrarySource(tc.source);
      await screen.findByText("音楽はまだありません。");
      await user.click(screen.getByRole("button", { name: "端末のライブラリを読み込む" }));
      await waitFor(() => {
        const card = document.querySelector(".ongaku-device-library [data-library-state]");
        expect(card?.getAttribute("data-library-state")).toBe(tc.expectedState);
      });
      if (/^[A-Z_]+$/.test(tc.expectedText)) {
        // A code is for the tests and the log, not for the person: it is an attribute, never text on the screen.
        expect(document.querySelector(".ongaku-device-library [data-library-state]")?.getAttribute("data-library-code")).toBe(tc.expectedText);
        expect(screen.queryByText(tc.expectedText)).toBeNull();
      } else {
        expect(screen.getByText(tc.expectedText)).toBeInTheDocument();
      }
      expect(document.querySelectorAll(".ongaku-device-library li")).toHaveLength(0);
      if (tc.expectedState === "malformed-cursor") {
        expect(isMalformedCursor(await tc.source.read())).toBe(true);
      }
    }
  });

  it("default screen fails closed with LIBRARY_READ_DENIED before grant and BRIDGE_UNAVAILABLE after grant", async () => {
    const user = userEvent.setup();
    const r = renderOngaku();
    await screen.findByText("音楽はまだありません。");
    await user.click(screen.getByRole("button", { name: "端末のライブラリを読み込む" }));
    await waitFor(() => expect(document.querySelector("[data-library-code=LIBRARY_READ_DENIED]")).not.toBeNull());
    expect(document.querySelectorAll(".ongaku-device-library li")).toHaveLength(0);

    const granted = r.engine.execute("grant-library-access", {
      grantId: "g-read-default",
      capability: "library-read",
      grantedTo: "watashi",
      grantedBy: "watashi",
      egressPermitted: false,
      executionMode: "VALIDATE_AND_EXECUTE",
      validationDigest: "test-digest",
      governanceStatus: "admitted",
      createdAt: "2026-12-24T12:00:00.000Z",
    });
    expect(granted.ok).toBe(true);
    await user.click(screen.getByRole("button", { name: "端末のライブラリを読み込む" }));
    await waitFor(() => expect(document.querySelector("[data-library-code=BRIDGE_UNAVAILABLE]")).not.toBeNull());
    expect(document.querySelectorAll(".ongaku-device-library li")).toHaveLength(0);
  });
});
