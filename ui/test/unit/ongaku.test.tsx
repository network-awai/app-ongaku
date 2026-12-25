import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it } from "vitest";
import { OngakuScreen, type ScreenState } from "../../src/OngakuScreen.js";
import { createPublishBroker, PUBLISH_SELECTOR } from "../../src/consent.js";
import { renderOngaku } from "./helpers.js";

const labels: Record<ScreenState, string> = {
  loading: "音楽を読み込んでいます。",
  empty: "音楽はまだありません。",
  denied: "音楽を表示できません。",
  error: "音楽を読み込めませんでした。",
  stale: "音楽が古い可能性があります。",
  unknown: "音楽の状態を確認できません。",
};

afterEach(cleanup);

describe("OngakuScreen", () => {
  it.each(Object.entries(labels) as Array<[ScreenState, string]>)('renders %s distinctly', (state, label) => {
    render(<OngakuScreen forcedState={state} />);
    expect(screen.getByRole("heading", { name: label })).toBeInTheDocument();
    expect(screen.queryByText(state)).toBeNull();
  });

  it("does not show zero for an unconfirmed state", () => {
    render(<OngakuScreen forcedState="unknown" />);
    expect(screen.queryByText(/0 曲|0件/)).not.toBeInTheDocument();
  });

  it("renders the workspace through OsdkProvider and creates a playlist", async () => {
    const r = renderOngaku();
    const user = userEvent.setup();
    expect(await screen.findByRole("heading", { name: "プレイリスト" })).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "新しいプレイリストを作る" }));
    await waitFor(() => expect(r.engine.view.list("Playlist")).toHaveLength(1));
    expect(r.engine.view.list("Playlist")[0]).toMatchObject({ visibility: "private" });
  });

  it("gives a playlist the name that was typed, and refuses an empty one", async () => {
    const r = renderOngaku();
    const user = userEvent.setup();
    await screen.findByText("音楽はまだありません。");
    await user.click(await screen.findByRole("button", { name: "新しいプレイリストを作る" }));
    await waitFor(() => expect(r.engine.view.list("Playlist")).toHaveLength(1));
    await screen.findByRole("heading", { name: "プレイリスト" });
    await user.click(await screen.findByRole("button", { name: "新しいプレイリストを作る" }));
    const field = await screen.findByLabelText("プレイリスト名");
    await user.clear(field);
    expect(screen.getByRole("button", { name: "作る" })).toBeDisabled();
    await user.type(field, "朝の曲");
    await user.click(screen.getByRole("button", { name: "作る" }));
    await waitFor(() => expect(r.engine.view.list("Playlist").map((p) => p.name)).toContain("朝の曲"));
  });

  it("declares publication through the canonical runtime broker", () => {
    const operation = createPublishBroker(async () => ({ published: true })).operations[0] as { consent: string; endpoint: { "browser-action": string } };
    expect(PUBLISH_SELECTOR).toMatchObject({ capability: "awai.ongaku.publish", service: "user-selected-recipient", operation: "publish-playlist" });
    expect(operation.consent).toBe("each-operation");
    expect(operation.endpoint["browser-action"]).toBe("publish");
  });
});
