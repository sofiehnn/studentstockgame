import React, { useEffect, useMemo, useRef, useState } from "react";
import { Trophy, Plus, RefreshCw, Lock, Download, HelpCircle, Trash2, Link as LinkIcon, Settings, ExternalLink } from "lucide-react";

// --- Quick start (read me in code comments) ---
// 1) Create a Google Sheet with headers: Team, Ticker, Price (Price uses =GOOGLEFINANCE(Ticker, "price"))
// 2) Publish the sheet to the web (File → Share → Publish to web → Entire Document → CSV)
// 3) Copy the CSV URL and paste it into the "Prices CSV URL" field below
// 4) Add teams (Team name + Ticker) and press "Sync prices" once, then "Lock picks" to capture initial price & shares
// 5) Set auto-refresh interval if desired. The dashboard will show daily P/L and a live leaderboard.
// Note: Using a published Google Sheet avoids API keys and handles market updates on Google's side.

// --- Types ---
type Team = {
  id: string;
  name: string;
  ticker: string;
  initialPrice?: number; // locked when game starts for this team
  shares?: number; // computed from budget / initialPrice
  currentPrice?: number; // from CSV
  lastPriceAt?: string; // ISO
};

type SettingsState = {
  budget: number;
  csvUrl: string;
  autoRefreshSeconds: number; // 0 = off
  currency: string; // display only
};

// --- Helpers ---
const fmt = (n: number | undefined, currency = "€") =>
  typeof n === "number" && isFinite(n)
    ? `${currency}${n.toLocaleString(undefined, { maximumFractionDigits: 2 })}`
    : "—";

const pct = (n: number | undefined) =>
  typeof n === "number" && isFinite(n)
    ? `${(n * 100).toFixed(2)}%`
    : "—";

const uid = () => Math.random().toString(36).slice(2, 9);

// --- Local storage ---
const LS_KEY = "bp-stock-game:v1";
function loadState(): { teams: Team[]; settings: SettingsState } | null {
  try {
    const raw = localStorage.getItem(LS_KEY);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}
function saveState(teams: Team[], settings: SettingsState) {
  try {
    localStorage.setItem(LS_KEY, JSON.stringify({ teams, settings }));
  } catch {}
}

// --- CSV parsing ---
function parseCSV(text: string): { rows: Record<string, string>[] } {
  const lines = text.split(/\r?\n/).filter(Boolean);
  if (!lines.length) return { rows: [] };
  const headers = lines[0].split(",").map((s) => s.trim());
  const rows = lines.slice(1).map((line) => {
    const cols = line.split(",");
    const rec: Record<string, string> = {};
    headers.forEach((h, i) => (rec[h] = (cols[i] ?? "").trim()));
    return rec;
  });
  return { rows };
}

// --- Main component ---
export default function App() {
  const initial = loadState();
  const [teams, setTeams] = useState<Team[]>(initial?.teams ?? []);
  const [settings, setSettings] = useState<SettingsState>(
    initial?.settings ?? {
      budget: 100,
      csvUrl: "",
      autoRefreshSeconds: 0,
      currency: "€",
    }
  );
  const [addName, setAddName] = useState("");
  const [addTicker, setAddTicker] = useState("");
  const [loading, setLoading] = useState(false);
  const [message, setMessage] = useState<string>("");
  const timerRef = useRef<number | null>(null);

  useEffect(() => saveState(teams, settings), [teams, settings]);

  // Auto-refresh ticker prices if configured
  useEffect(() => {
    if (timerRef.current) {
      window.clearInterval(timerRef.current);
      timerRef.current = null;
    }
    if (settings.autoRefreshSeconds > 0 && settings.csvUrl) {
      const id = window.setInterval(() => {
        syncPrices();
      }, settings.autoRefreshSeconds * 1000);
      timerRef.current = id;
      return () => {
        if (timerRef.current) window.clearInterval(timerRef.current);
      };
    }
  }, [settings.autoRefreshSeconds, settings.csvUrl, teams.length]);

  const leaderboard = useMemo(() => {
    return teams
      .map((t) => {
        const shares = t.shares ?? (t.initialPrice ? settings.budget / t.initialPrice : undefined);
        const currentVal = shares && t.currentPrice ? shares * t.currentPrice : undefined;
        const initialVal = shares ? settings.budget : undefined; // by construction shares = budget/initial
        const pnlAbs = currentVal && initialVal ? currentVal - initialVal : undefined;
        const pnlPct = currentVal && initialVal ? pnlAbs / initialVal : undefined;
        return { ...t, shares, currentVal, pnlAbs, pnlPct };
      })
      .sort((a, b) => (b.pnlPct ?? -Infinity) - (a.pnlPct ?? -Infinity));
  }, [teams, settings.budget]);

  async function syncPrices() {
    if (!settings.csvUrl) return setMessage("Please paste a Prices CSV URL first.");
    setLoading(true);
    setMessage("");
    try {
      const res = await fetch(settings.csvUrl);
      if (!res.ok) throw new Error(`Fetch failed: ${res.status}`);
      const text = await res.text();
      const { rows } = parseCSV(text);
      if (!rows.length) throw new Error("No rows in CSV.");

      // Attempt to map by Ticker; also accept headers: Team, Ticker, Price
      const next = teams.map((t) => {
        const row = rows.find((r) => (r.Ticker ?? r.ticker ?? "").toUpperCase() === t.ticker.toUpperCase());
        const priceStr = row?.Price ?? row?.price ?? row?.CurrentPrice ?? row?.currentprice;
        const price = priceStr ? Number(priceStr.replace(/[^0-9.\-]/g, "")) : NaN;
        if (!row || !isFinite(price)) return t; // keep old if no match
        return {
          ...t,
          currentPrice: price,
          lastPriceAt: new Date().toISOString(),
        };
      });
      setTeams(next);
      setMessage(`Synced ${rows.length} price rows.`);
    } catch (e: any) {
      console.error(e);
      setMessage(e?.message || "Failed to sync prices.");
    } finally {
      setLoading(false);
    }
  }

  function lockPicks() {
    // Locks initial price and shares for any team missing them (uses currentPrice if present)
    const next = teams.map((t) => {
      if (t.initialPrice && t.shares) return t;
      if (!t.currentPrice || !isFinite(t.currentPrice)) return t; // cannot lock without price
      const initialPrice = t.currentPrice;
      const shares = settings.budget / initialPrice;
      return { ...t, initialPrice, shares };
    });
    setTeams(next);
    setMessage("Locked picks for teams that had a current price.");
  }

  function resetGame() {
    if (!confirm("Reset all locked prices and shares? This keeps teams but restarts the game.")) return;
    setTeams((ts) => ts.map(({ id, name, ticker, currentPrice, lastPriceAt }) => ({ id, name, ticker, currentPrice, lastPriceAt })));
    setMessage("Game reset. Initial prices cleared.");
  }

  function addTeam() {
    if (!addName.trim() || !addTicker.trim()) return;
    if (teams.some((t) => t.name.toLowerCase() === addName.trim().toLowerCase())) {
      return setMessage("Team name already exists.");
    }
    setTeams((ts) => [
      ...ts,
      {
        id: uid(),
        name: addName.trim(),
        ticker: addTicker.trim().toUpperCase(),
      },
    ]);
    setAddName("");
    setAddTicker("");
  }

  function removeTeam(id: string) {
    setTeams((ts) => ts.filter((t) => t.id !== id));
  }

  function exportCSV() {
    const header = ["Team", "Ticker", "InitialPrice", "Shares", "CurrentPrice", "LastPriceAt"].join(",");
    const lines = teams.map((t) => [
      t.name,
      t.ticker,
      t.initialPrice ?? "",
      t.shares ?? "",
      t.currentPrice ?? "",
      t.lastPriceAt ?? "",
    ].join(","));
    const blob = new Blob([header + "\n" + lines.join("\n")], { type: "text/csv" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `stock-game-${new Date().toISOString().slice(0,10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  }

  const anyLocked = teams.some((t) => t.initialPrice && t.shares);
  const canLock = teams.some((t) => !t.initialPrice && t.currentPrice);

  return (
    <div className="min-h-screen bg-neutral-50 text-neutral-900">
      <header className="sticky top-0 z-10 bg-white/80 backdrop-blur border-b border-neutral-200">
        <div className="max-w-6xl mx-auto px-4 py-3 flex items-center gap-3">
          <Trophy className="w-6 h-6" />
          <h1 className="text-xl font-semibold">Business Professionals · Stock Game</h1>
          <span className="ml-auto text-sm text-neutral-500">{new Date().toLocaleString()}</span>
        </div>
      </header>

      <main className="max-w-6xl mx-auto px-4 py-6 grid gap-6">
        {/* Controls */}
        <section className="grid md:grid-cols-3 gap-4">
          <div className="p-4 bg-white rounded-2xl shadow-sm border border-neutral-200">
            <div className="flex items-center justify-between mb-2">
              <h2 className="font-semibold">Game Settings</h2>
              <Settings className="w-4 h-4 text-neutral-500" />
            </div>
            <label className="text-sm text-neutral-600">Starting Budget</label>
            <div className="mt-1 flex items-center gap-2">
              <input
                type="number"
                className="w-32 rounded-xl border border-neutral-300 px-3 py-2"
                min={1}
                value={settings.budget}
                onChange={(e) => setSettings({ ...settings, budget: Number(e.target.value) })}
              />
              <select
                className="rounded-xl border border-neutral-300 px-3 py-2"
                value={settings.currency}
                onChange={(e) => setSettings({ ...settings, currency: e.target.value })}
              >
                <option value="€">EUR (€)</option>
                <option value="$">USD ($)</option>
                <option value="£">GBP (£)</option>
              </select>
            </div>
            <div className="mt-4">
              <label className="text-sm text-neutral-600">Auto‑refresh (seconds)</label>
              <input
                type="number"
                min={0}
                className="mt-1 w-32 rounded-xl border border-neutral-300 px-3 py-2"
                value={settings.autoRefreshSeconds}
                onChange={(e) => setSettings({ ...settings, autoRefreshSeconds: Number(e.target.value) })}
              />
              <p className="mt-1 text-xs text-neutral-500">Set 0 to disable auto refresh.</p>
            </div>
            <div className="mt-4 flex gap-2">
              <button
                onClick={resetGame}
                className="rounded-xl border px-3 py-2 text-sm hover:bg-neutral-50"
                title="Clear initial prices & shares"
              >Reset game</button>
              <button
                onClick={exportCSV}
                className="rounded-xl border px-3 py-2 text-sm hover:bg-neutral-50 flex items-center gap-1"
              >
                <Download className="w-4 h-4" /> Export CSV
              </button>
            </div>
          </div>

          <div className="p-4 bg-white rounded-2xl shadow-sm border border-neutral-200">
            <div className="flex items-center justify-between mb-2">
              <h2 className="font-semibold">Prices Source</h2>
              <LinkIcon className="w-4 h-4 text-neutral-500" />
            </div>
            <label className="text-sm text-neutral-600">Prices CSV URL</label>
            <input
              value={settings.csvUrl}
              onChange={(e) => setSettings({ ...settings, csvUrl: e.target.value })}
              placeholder="Paste published Google Sheet CSV link"
              className="mt-1 w-full rounded-xl border border-neutral-300 px-3 py-2"
            />
            <div className="mt-3 flex gap-2">
              <button
                onClick={syncPrices}
                disabled={loading}
                className="rounded-xl bg-neutral-900 text-white px-3 py-2 text-sm flex items-center gap-2 disabled:opacity-60"
              >
                <RefreshCw className={"w-4 h-4 " + (loading ? "animate-spin" : "")} />
                Sync prices
              </button>
              <button
                onClick={lockPicks}
                disabled={!canLock}
                className="rounded-xl border px-3 py-2 text-sm hover:bg-neutral-50 flex items-center gap-2 disabled:opacity-50"
                title="Locks initial price & shares for any team that has a current price"
              >
                <Lock className="w-4 h-4" /> Lock picks
              </button>
            </div>
            <p className="mt-2 text-xs text-neutral-500">
              CSV must contain columns: <span className="font-medium">Ticker</span> and <span className="font-medium">Price</span>. Optional: Team
              <br />Tip: In Google Sheets use <code>=GOOGLEFINANCE(A2, "price")</code> in the <em>Price</em> column.
            </p>
          </div>

          <div className="p-4 bg-white rounded-2xl shadow-sm border border-neutral-200">
            <div className="flex items-center justify-between mb-2">
              <h2 className="font-semibold">Add Team</h2>
              <Plus className="w-4 h-4 text-neutral-500" />
            </div>
            <div className="grid grid-cols-1 gap-2">
              <input
                placeholder="Team name"
                value={addName}
                onChange={(e) => setAddName(e.target.value)}
                className="rounded-xl border border-neutral-300 px-3 py-2"
              />
              <input
                placeholder="Ticker (e.g., AAPL, ASML.AS)"
                value={addTicker}
                onChange={(e) => setAddTicker(e.target.value)}
                className="rounded-xl border border-neutral-300 px-3 py-2"
              />
              <button
                onClick={addTeam}
                className="rounded-xl bg-neutral-900 text-white px-3 py-2 text-sm"
              >Add</button>
            </div>
            <p className="mt-2 text-xs text-neutral-500">Tickers must match the CSV exactly so prices can sync.</p>
          </div>
        </section>

        {/* Leaderboard */}
        <section className="p-4 bg-white rounded-2xl shadow-sm border border-neutral-200">
          <div className="flex items-center gap-2 mb-3">
            <Trophy className="w-5 h-5" />
            <h2 className="font-semibold">Leaderboard</h2>
            <span className="ml-auto text-sm text-neutral-500">Budget: {fmt(settings.budget, settings.currency)}</span>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="text-left text-neutral-600">
                  <th className="py-2 pr-4">#</th>
                  <th className="py-2 pr-4">Team</th>
                  <th className="py-2 pr-4">Ticker</th>
                  <th className="py-2 pr-4">Initial Price</th>
                  <th className="py-2 pr-4">Shares</th>
                  <th className="py-2 pr-4">Current Price</th>
                  <th className="py-2 pr-4">Value</th>
                  <th className="py-2 pr-4">P/L</th>
                  <th className="py-2 pr-4">P/L %</th>
                  <th className="py-2 pr-4">Actions</th>
                </tr>
              </thead>
              <tbody>
                {leaderboard.map((t, i) => (
                  <tr key={t.id} className="border-t border-neutral-100 hover:bg-neutral-50">
                    <td className="py-2 pr-4">{i + 1}</td>
                    <td className="py-2 pr-4 font-medium">{t.name}</td>
                    <td className="py-2 pr-4">
                      <a
                        className="text-neutral-800 underline decoration-dotted underline-offset-2 flex items-center gap-1"
                        href={`https://www.google.com/finance/quote/${encodeURIComponent(t.ticker)}`}
                        target="_blank" rel="noreferrer"
                      >
                        {t.ticker}
                        <ExternalLink className="w-3.5 h-3.5" />
                      </a>
                    </td>
                    <td className="py-2 pr-4">{fmt(t.initialPrice, settings.currency)}</td>
                    <td className="py-2 pr-4">{t.shares ? t.shares.toFixed(4) : "—"}</td>
                    <td className="py-2 pr-4">{fmt(t.currentPrice, settings.currency)}</td>
                    <td className="py-2 pr-4">{fmt(t.currentVal as number | undefined, settings.currency)}</td>
                    <td className={"py-2 pr-4 " + ((t.pnlAbs ?? 0) >= 0 ? "text-green-600" : "text-red-600")}>{fmt(t.pnlAbs as number | undefined, settings.currency)}</td>
                    <td className={"py-2 pr-4 " + ((t.pnlPct ?? 0) >= 0 ? "text-green-600" : "text-red-600")}>{pct(t.pnlPct as number | undefined)}</td>
                    <td className="py-2 pr-4">
                      <button
                        onClick={() => removeTeam(t.id)}
                        className="rounded-lg border px-2 py-1 text-xs hover:bg-neutral-50 flex items-center gap-1"
                        title="Remove team"
                      >
                        <Trash2 className="w-3.5 h-3.5" /> Remove
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="mt-2 text-xs text-neutral-500">Last price sync: {teams.some(t => t.lastPriceAt) ? new Date(Math.max(...teams.map(t => t.lastPriceAt ? Date.parse(t.lastPriceAt) : 0))).toLocaleString() : "—"}</p>
        </section>

        {/* Teams raw list / manage */}
        <section className="p-4 bg-white rounded-2xl shadow-sm border border-neutral-200">
          <div className="flex items-center justify-between">
            <h2 className="font-semibold">Teams</h2>
            {message && <span className="text-sm text-neutral-600">{message}</span>}
          </div>
          <div className="mt-3 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {teams.map((t) => (
              <div key={t.id} className="rounded-2xl border border-neutral-200 p-3 bg-neutral-50">
                <div className="flex items-center justify-between">
                  <div>
                    <div className="font-medium">{t.name}</div>
                    <div className="text-xs text-neutral-600">{t.ticker}</div>
                  </div>
                  {t.initialPrice && (
                    <span className="text-xs rounded-full bg-neutral-900 text-white px-2 py-1">Locked</span>
                  )}
                </div>
                <div className="mt-2 grid grid-cols-2 gap-2 text-sm">
                  <div>
                    <div className="text-neutral-500">Initial</div>
                    <div>{fmt(t.initialPrice, settings.currency)}</div>
                  </div>
                  <div>
                    <div className="text-neutral-500">Current</div>
                    <div>{fmt(t.currentPrice, settings.currency)}</div>
                  </div>
                  <div>
                    <div className="text-neutral-500">Shares</div>
                    <div>{t.shares ? t.shares.toFixed(4) : "—"}</div>
                  </div>
                  <div>
                    <div className="text-neutral-500">Updated</div>
                    <div>{t.lastPriceAt ? new Date(t.lastPriceAt).toLocaleTimeString() : "—"}</div>
                  </div>
                </div>
              </div>
            ))}
          </div>
          {teams.length === 0 && (
            <div className="text-sm text-neutral-600">No teams yet. Add teams above to begin.</div>
          )}
        </section>

        {/* Help card */}
        <section className="p-4 bg-white rounded-2xl shadow-sm border border-neutral-200">
          <div className="flex items-center gap-2 mb-2">
            <HelpCircle className="w-5 h-5" />
            <h2 className="font-semibold">How to set up the Prices CSV (Google Sheets)</h2>
          </div>
          <ol className="list-decimal pl-5 text-sm space-y-1 text-neutral-700">
            <li>Create columns: <b>Team</b> (optional), <b>Ticker</b>, <b>Price</b>.</li>
            <li>In <b>Price</b>, use <code>=GOOGLEFINANCE(B2, "price")</code> and fill down.</li>
            <li>Menu: <b>File → Share → Publish to web</b>, choose <b>Entire document</b> and <b>CSV</b>, then copy the link.</li>
            <li>Paste the link into <b>Prices CSV URL</b> (above) and click <b>Sync prices</b>.</li>
            <li>Click <b>Lock picks</b> once to capture each team’s initial price & shares from the synced price.</li>
          </ol>
          <p className="mt-2 text-xs text-neutral-500">Privacy tip: Use a sheet dedicated to tickers & prices only (no student names/emails). You can keep the actual analysis in a separate private sheet or Notion page.</p>
        </section>
      </main>

      <footer className="max-w-6xl mx-auto px-4 py-8 text-xs text-neutral-500">
        Built for the Business Professionals course. No financial advice — this is a learning game.
      </footer>
    </div>
  );
}
