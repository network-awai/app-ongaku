import type { Client } from "@osdk/client";
import { OsdkProvider } from "@osdk/react";
import { OsdkThemeProvider } from "@osdk/react-components/experimental/theme";
import { bind_native } from "@awai/ui/react";
import { useEffect } from "react";
import { OngakuScreen } from "./OngakuScreen.js";
import type { AwaiHost } from "./awai-osdk/host.js";
import { AwaiProvider } from "./awai-osdk/osdk.js";
import type { LocalOntologyEngine } from "./awai-osdk/engine.js";
import type { LibrarySource } from "./library-source.js";

export interface AppProps {
  client?: Client;
  engine?: LocalOntologyEngine;
  host?: AwaiHost;
  me?: string;
  librarySource?: LibrarySource;
}

export function App({ client, engine, host, me, librarySource }: AppProps) {
  useEffect(() => bind_native(document.documentElement, { tonal: ".awai-button--tonal", text: ".awai-button--text", skip: ".kotoba-client-consent,.ongaku-list-row" }), []);
  return (
    <OsdkThemeProvider defaultTheme="system">
      {client && engine && host && me ? (
        <OsdkProvider client={client}>
          <AwaiProvider client={client} engine={engine} host={host} me={me}>
            {engine.journalUnreadable ? (
              <div className="awai-status" role="alert">
                <span>保存内容を読めません。元のデータは保持し、上書きを停止しました。</span>
                <button type="button" className="awai-button awai-button--text" onClick={() => window.location.reload()}>
                  再読み込みする
                </button>
              </div>
            ) : null}
            <OngakuScreen librarySource={librarySource} />
          </AwaiProvider>
        </OsdkProvider>
      ) : (
        <OngakuScreen forcedState="empty" />
      )}
    </OsdkThemeProvider>
  );
}
