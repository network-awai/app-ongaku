import { describe, expect, it } from "vitest";
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import {
  app,
  call,
  operations,
  protocol,
  screens,
} from "../../../operations/ongaku.mts";

const root = resolve(import.meta.dirname, "../../..");
const descriptor = JSON.parse(readFileSync(resolve(root, "operations/descriptor.json"), "utf8"));
const ontology = JSON.parse(readFileSync(resolve(root, "osdk/ontology.json"), "utf8"));

describe("Ongaku app-local operations module", () => {
  it("keeps the app identity and exposes the app-body screen", () => {
    const tauri = JSON.parse(readFileSync(resolve(root, "ui/src-tauri/tauri.conf.json"), "utf8"));
    expect(app.appId).toBe(tauri.identifier);
    expect(app.appId).toBe("network.awai.ongaku");
    expect(screens).toHaveLength(1);
    expect(screens[0]).toMatchObject({ id: "app", title: "Ongaku" });
    expect(protocol.resourceUri).toBe("ui://network.awai.ongaku/app");
    expect(descriptor.screen).toMatchObject({ id: "app", title: "Ongaku" });
    expect(screens[0].html()).toMatch(/<!doctype html>/i);
    expect(screens[0].html()).toMatch(/__ONGAKU_MCP_STORAGE__/);
    expect(existsSync(resolve(root, "ui/src/App.tsx"))).toBe(true);
    expect(existsSync(resolve(root, "ui/src/OngakuScreen.tsx"))).toBe(true);
  });

  it("generates every object read and consent-gated action from the checked-in ontology", () => {
    expect(descriptor.catalog.objects).toEqual(Object.keys(ontology.ontology.objectTypes));
    expect(descriptor.catalog.actions).toEqual(Object.keys(ontology.ontology.actionTypes));
    expect(descriptor.catalog.functions).toEqual(Object.keys(ontology.ontology.queryTypes ?? {}));
    expect(descriptor.operations).toHaveLength(12);
    expect(descriptor.screenTools).toHaveLength(2);
    expect(operations).toHaveLength(14);
    expect(operations.filter((operation) => operation.readOnly)).toHaveLength(7);
    expect(operations.filter((operation) => !operation.readOnly)).toHaveLength(7);
    expect(descriptor.operations.filter((operation: any) => operation.sourceKind === "object").every((operation: any) => operation.readOnly)).toBe(true);
    expect(descriptor.mcpTools.filter((tool: any) => tool.sourceKind === "action").every((tool: any) => tool.consentRequired === true)).toBe(true);
    expect(descriptor.screenTools.map((operation: any) => operation.name)).toEqual(["get_state", "put_state"]);
    expect(descriptor.bridgeRegistration).toMatchObject({
      registry: "packages/itonami-mcp-app/apps.json",
      appId: "network.awai.ongaku",
      prefix: "ongaku",
    });
  });

  it("exposes only the catalog operations and rejects unknown names", () => {
    expect(operations.map((operation) => operation.name)).toEqual([
      "list_artist",
      "list_album",
      "list_track",
      "list_playlist",
      "list_playback_session",
      "list_library_grant",
      "register_artist",
      "catalog_album",
      "create_playlist",
      "start_playback_session",
      "grant_library_access",
      "revoke_library_grant",
      "get_state",
      "put_state",
    ]);
    expect(call("list_artist", {})).toMatchObject({ structured: { Artist: [], count: 0 } });
    expect(() => call("not_an_operation", {})).toThrow(/unknown operation/);
  });

  it("writes through the app runtime and its validation rules", () => {
    const now = new Date().toISOString();
    const created = call("create_playlist", { playlistId: "playlist-test", name: "朝の音楽", visibility: "private", trackCount: 0, createdAt: now });
    expect(created.structured.result).toMatchObject({ ok: true, objectType: "Playlist", primaryKey: "playlist-test" });
    expect(call("list_playlist", {})).toMatchObject({ structured: { count: 1 } });
    expect(() => call("create_playlist", { playlistId: "playlist-test", name: "重複", visibility: "private", trackCount: 0, createdAt: now })).toThrow(/DUPLICATE_PRIMARY_KEY/);
  });

  it("publishes MCP, AG-UI, and A2UI mapping evidence for every operation", () => {
    expect(protocol.schema).toBe("awai.app.operations-protocol.v1");
    expect(protocol.mcp.tools).toHaveLength(12);
    expect(protocol.mcp.tools.filter((tool: any) => tool.readOnly)).toHaveLength(6);
    expect(protocol.mcp.tools.filter((tool: any) => tool.consentRequired)).toHaveLength(6);
    expect(protocol.mcp.tools.every((tool: any) => tool.resourceUri === "ui://network.awai.ongaku/app")).toBe(true);
    expect(protocol.agUi).toHaveLength(12);
    expect(protocol.agUi.filter((mapping: any) => mapping.eventName === "STATE_SNAPSHOT")).toHaveLength(6);
    expect(protocol.agUi.filter((mapping: any) => mapping.eventName === "ACTION_REQUEST")).toHaveLength(6);
    expect(protocol.a2ui).toHaveLength(12);
    expect(protocol.a2ui.filter((mapping: any) => mapping.componentType === "List")).toHaveLength(6);
    expect(protocol.a2ui.filter((mapping: any) => mapping.componentType === "Button")).toHaveLength(6);
    expect(protocol.a2ui.filter((mapping: any) => mapping.componentType === "Text")).toHaveLength(0);
    expect(JSON.stringify(protocol)).not.toMatch(/password|token|secret/i);
  });
});
