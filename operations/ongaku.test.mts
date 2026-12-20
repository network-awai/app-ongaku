import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { test } from "node:test";

const root = resolve(import.meta.dirname, "..");
const descriptor = JSON.parse(readFileSync(resolve(root, "operations/descriptor.json"), "utf8"));
const ontology = JSON.parse(readFileSync(resolve(root, "osdk/ontology.json"), "utf8"));

test("Ongaku descriptor is generated from the app ontology catalog", () => {
  assert.equal(descriptor.appId, "network.awai.ongaku");
  assert.equal(descriptor.screen.id, "app");
  assert.equal(descriptor.operationsModule, "operations/ongaku.mts");
  assert.equal(descriptor.bridgeRegistration.appId, descriptor.appId);
  assert.equal(descriptor.bridgeRegistration.prefix, "ongaku");
  assert.equal(descriptor.bridgeRegistration.registry, "packages/itonami-mcp-app/apps.json");
  assert.deepEqual(descriptor.catalog.objects, ["Artist", "Album", "Track", "Playlist", "PlaybackSession", "LibraryGrant"]);
  assert.deepEqual(descriptor.catalog.actions, ["register-artist", "catalog-album", "create-playlist", "start-playback-session", "grant-library-access", "revoke-library-grant"]);
  assert.equal(descriptor.catalog.toolCount, 12);
  assert.equal(descriptor.operations.length, 12);
  assert.equal(descriptor.operations.filter((operation: any) => operation.readOnly).length, 6);
  assert.equal(descriptor.operations.filter((operation: any) => !operation.readOnly).length, 6);
  assert.equal(descriptor.screenTools.length, 2);
  assert.equal(descriptor.screenTools.filter((operation: any) => operation.visibility?.[0] === "app").length, 2);
});

test("every descriptor operation maps to an MCP tool, AG-UI event and A2UI component", () => {
  for (const operation of descriptor.operations) {
    const tool = descriptor.mcpTools.find((entry: any) => entry.operationId === operation.name);
    assert.ok(tool, `missing MCP tool for ${operation.name}`);
    assert.equal(tool.consentRequired, !operation.readOnly);
    assert.equal(tool.resourceUri, "ui://network.awai.ongaku/app");
    const agUi = descriptor.agUiMappings.find((entry: any) => entry.operationId === operation.name);
    assert.ok(agUi, `missing AG-UI mapping for ${operation.name}`);
    assert.equal(agUi.eventName, operation.readOnly ? "STATE_SNAPSHOT" : "ACTION_REQUEST");
    const a2ui = descriptor.a2UiMappings.find((entry: any) => entry.operationId === operation.name);
    assert.ok(a2ui, `missing A2UI mapping for ${operation.name}`);
    assert.equal(a2ui.componentType, operation.readOnly ? "List" : "Button");
  }
  assert.ok(descriptor.a2UiMappings.every((entry: any) => entry.componentType !== "Text" || entry.sourceKind === "function"));
});

test("the operations module loads, exposes tools and serves the app-body screen", async () => {
  const mod = await import("./ongaku.mts");
  assert.equal(mod.app.appId, "network.awai.ongaku");
  assert.equal(mod.operations.length, 14);
  assert.deepEqual(mod.screens.map((screen: any) => screen.id), ["app"]);
  assert.match(mod.operations.find((operation: any) => operation.name === "register_artist").consent({}), /音楽/);
  assert.match(mod.operations.find((operation: any) => operation.name === "put_state").consent({}), /状態/);
  assert.match(mod.screens[0].html(), /<!doctype html>/i);
});

test("screen tools carry app-only visibility and consent-gated writes", () => {
  assert.deepEqual(descriptor.screenTools.map((operation: any) => operation.name), ["get_state", "put_state"]);
  assert.deepEqual(descriptor.screenTools.map((operation: any) => operation.visibility), [["app"], ["app"]]);
  assert.equal(descriptor.screenTools.find((operation: any) => operation.name === "put_state").destructive, true);
  assert.equal(descriptor.screenTools.find((operation: any) => operation.name === "put_state").readOnly, false);
});

test("the ontology source contains no orphan object or action outside the descriptor", () => {
  assert.deepEqual(Object.keys(ontology.ontology.objectTypes).filter((name) => descriptor.catalog.objects.includes(name)).sort(), [...descriptor.catalog.objects].sort());
  assert.deepEqual(Object.keys(ontology.ontology.actionTypes).sort(), [...descriptor.catalog.actions].sort());
});
