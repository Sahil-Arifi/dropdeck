import { useEffect, useMemo, useRef, useState } from "react";
import { json, type Game, type Profile, type Shelf } from "./catalog";

const key = (id?: string) => "dropdeck.local.1." + (id || "guest");
type Entry = Profile["entries"][number];

// Exact title and store, with a separate namespace for DLC and other extras.
export const titleKey = (g: Game) =>
  JSON.stringify([g.store, g.title.normalize("NFC").trim().replace(/\s+/g, " ").toLowerCase(),
    g.productType || (g.kind === "dlc" ? "DLC" : "Game")]);

function guestEntries(storageKey: string): Entry[] {
  const entries = JSON.parse(localStorage.getItem(storageKey) ?? "[]");
  if (!Array.isArray(entries) || entries.some(e => !e?.game?.id || typeof e.game.title !== "string" ||
      !["saved", "claimed"].includes(e.shelf))) throw Error("Invalid guest library");
  return entries;
}

function index(entries: Entry[]) {
  const saved = new Map<string, Game>();
  const claimed = new Map<string, Game>();
  const imported = new Map<string, Game>();
  for (const { shelf, game } of entries) {
    if (shelf === "saved") saved.set(game.id, game);
    else {
      claimed.set(game.id, game);
      if (game.imported && game.owned && game.store) imported.set(titleKey(game), game);
    }
  }
  const findOwned = (game: Game) => {
    const direct = claimed.get(game.id);
    if (direct && (!game.store || !direct.store || game.store === direct.store)) return direct;
    return game.store ? imported.get(titleKey(game)) : undefined;
  };
  return { saved, findOwned, owns: (game: Game) => !!findOwned(game) };
}

export function useCollection(notify: (text: string) => void) {
  const [profile, profileSet] = useState<Profile>({ entries: [] });
  const [ready, setReady] = useState(false);
  const [error, setError] = useState(false);
  const saving = useRef(false);
  const localKey = useRef("");
  const [revision, refresh] = useState(0);
  const [copying,setCopying] = useState(false);
  const browserGames = useMemo(() => {
    if (!profile.steam || profile.local || !ready) return [];
    const keys = new Set(profile.entries.map(e=>e.shelf+"/"+e.game.id));
    try {return guestEntries(key()).filter(e=>!keys.has(e.shelf+"/"+e.game.id));}
    catch {return [];}
  }, [profile,ready]);

  async function copyGames() {
    if (saving.current || !profile.steam || profile.local || !browserGames.length) return;
    saving.current = true;
    setCopying(true);
    try {
      // Newest first in both libraries. Copy in reverse batches to preserve that order.
      const batch:Entry[] = [];
      const submit = async () => {
        if (!batch.length) return;
        const result = await json<{ok:boolean}>("/api/library", {
          method:"POST", headers:{"Content-Type":"application/json"},
          body:JSON.stringify({action:"copyBrowser",expected:profile.steam,entries:batch}),
        });
        if (!result.ok) throw Error();
        batch.length=0;
      };
      let size = 0;
      for (const entry of [...browserGames].reverse()) {
        const {id,title,store,kind,image,url,owned,imported,startsAt,endsAt,productType} = entry.game;
        const clean = {shelf:entry.shelf,recorded:entry.recorded,game:{
          id,title,store,kind,image,url,owned,imported,startsAt,endsAt,productType
        }};
        const n = new TextEncoder().encode(JSON.stringify(clean)).length+1;
        if (size+n>15000 || batch.length===50) { await submit(); size=0; }
        batch.unshift(clean);
        size+=n;
      }
      await submit();
      notify("Browser games copied to your linked library.");
    } catch { notify("Some titles couldn’t be copied. Your browser copy is safe."); }
    finally { setCopying(false); saving.current=false; refresh(v=>v+1); }
  }
  const library = useMemo(() => index(profile.entries), [profile.entries]);

  useEffect(() => {
    const changed = (e: StorageEvent) => {
      if (!localKey.current || e.key !== localKey.current) return;
      try {
        const entries = guestEntries(e.key);
        profileSet(p => p.local && e.key === key(p.steam) ? { ...p, entries } : p);
        setError(false);
      } catch { setError(true); }
    };
    let previous: string | undefined;
    let importing = false;
    const synced = () => {
      // Results arrive per title. Refresh a remote library only at run boundaries.
      try {
        const status = JSON.parse(document.documentElement.dataset.dropdeck || "{}");
        const next = [Number(status.lastRun || 0), Number(status.library?.lastRun || 0)].join("/");
        if (!localKey.current && previous !== undefined && (previous !== next || (importing && !status.library?.running)))
          refresh((v) => v + 1);
        importing = status.library?.running === true;
        previous = next;
      } catch { /* Ignore incomplete status reports. */ }
    };
    synced();
    window.addEventListener("storage", changed);
    window.addEventListener("dropdeck:status", synced);
    return () => {
      window.removeEventListener("storage", changed);
      window.removeEventListener("dropdeck:status", synced);
    };
  }, []);

  useEffect(() => {
    let alive = true;
    json<Profile>("/api/library")
      .then((p) => {
        if (!alive) return;
        const entries = p.local ? guestEntries(key(p.steam)) : p.entries;
        localKey.current = p.local ? key(p.steam) : "";
        setError(false);
        profileSet({ ...p, entries });
        setReady(true);
      })
      .catch(() => {
        if (alive) setError(true);
      });
    return () => { alive = false; };
  }, [revision]);

  async function toggle(g: Game, shelf: Shelf) {
    if (!ready || saving.current || error)
      return notify(error ? "Library unavailable. Reload and try again." : "Library is syncing. Try again in a moment.");
    saving.current = true;
    try {
      // A catalog offer may match an imported game with a different ID. Remove
      // the stored record, never add a second claim under the offer's ID.
      const existing = shelf === "claimed" ? library.findOwned(g) : library.saved.get(g.id);
      const active = !existing;
      const { id, title, image, store, url, kind, startsAt, endsAt, owned, imported, productType } = existing || g;
      const game = { id, title, image: image || "", store, url, kind, startsAt, endsAt, owned, imported, productType };
      const recorded = Date.now();
      const apply = (entries: Entry[]) => {
        if (active) {
          const current = index(entries);
          if (shelf === "claimed" ? current.owns(game) : current.saved.has(id)) return entries;
          return [{ shelf, game, recorded }, ...entries];
        }
        return entries.filter(e => !(e.game.id === id && e.shelf === shelf));
      };
      if (profile.local) {
        // Read again immediately before the write to retain same-browser imports
        // even if their storage event is still pending in this tab.
        const entries = apply(guestEntries(key(profile.steam)));
        localStorage.setItem(key(profile.steam), JSON.stringify(entries));
        profileSet({ ...profile, entries });
      } else {
        await json("/api/library", {
          method: "POST",
          body: JSON.stringify({ action: "update", shelf, active, game }),
          headers: { "Content-Type": "application/json" },
        });
        profileSet(p => p.steam === profile.steam ? { ...p, entries: apply(p.entries) } : p);
      }
      notify(shelf === "claimed"
        ? active ? "Added to your library" : "Removed from your library"
        : active ? "Saved to library" : "Removed from saved games");
    } catch {
      notify("Couldn’t save that change. Try again.");
    } finally {
      saving.current = false;
    }
  }

  return {
    profile, ready, error, copyGames, copying, browserCount:browserGames.length,
    owns: library.owns,
    saved: library.saved,
    save: (g: Game) => toggle(g, "saved"),
    record: (g: Game) => toggle(g, "claimed"),
    unlink: async () => {
      try {
        const result = await fetch("/api/steam", { method: "POST" });
        if (!result.ok) throw Error();
        location.href = "/";
      } catch {
        notify("Couldn’t sign out. Try again.");
      }
    },
  };
}
