import { render } from "@testing-library/react";
import { App } from "../../src/App.js";
import type { JournalStorage } from "../../src/awai-osdk/journal.js";
import { createTestHost } from "../../src/awai-osdk/host.js";
import { createOngakuEngine, ME } from "../../src/runtime.js";

export function memoryStorage() {
  const values = new Map<string, string>();
  return { getItem: (key: string) => values.get(key) ?? null, setItem: (key: string, value: string) => void values.set(key, value), values };
}

export function renderOngaku(opts: { journal?: JournalStorage } = {}) {
  const storage = memoryStorage();
  const engine = createOngakuEngine(opts.journal ?? { storage });
  const host = createTestHost();
  const client = engine.createClient();
  const utils = render(<App client={client} engine={engine} host={host} me={ME} />);
  return { ...utils, client, engine, host, storage };
}
