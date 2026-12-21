import { ArrowUpRight, Gamepad, Gamepad2, Joystick } from "lucide-react";
import type { CompanionStatus } from "./companion";
import "./consoles.css";

const consoles = [
  {
    name: "Xbox", Icon: Gamepad2,
    account: "https://account.microsoft.com/billing/orders", label: "Orders",
    play: "https://www.xbox.com/en-US/play", action: "Cloud play",
  },
  {
    name: "PlayStation", Icon: Gamepad,
    account: "https://library.playstation.com/", label: "Library",
    play: "https://www.playstation.com/en-us/support/games/find-download-games-ps-store/", action: "Download guide",
  },
  {
    name: "Nintendo", Icon: Joystick,
    account: "https://ec.nintendo.com/my/transactions/", label: "Purchases",
    play: "https://accounts.nintendo.com/portal/vgcs", action: "Game cards",
  },
];

function importState(name: string, status?: CompanionStatus) {
  if (!status) return "Sign in on the console site";
  if (!status.sync || !status.library?.enabled.includes(name)) return "Import off";
  const result = status.library.results[name];
  if (status.library.running) return "Checking libraries…";
  if (!result) return "Awaiting first import";
  if (result.status === "sign-in") return "Sign in to import";
  if (result.status === "review") return "Couldn’t read the list";
  if (result.status === "error") return "Import failed";
  if (result.status === "partial" && ["Xbox","Nintendo"].includes(name))
    return result.count + " found · Past " + (name === "Xbox" ? "7" : "2") + " years";
  const count = result.count.toLocaleString();
  return count + (result.count === 1 ? " game found" : " games found") +
    (result.status === "partial" ? " · Partial" : "");
}

export function ConsoleAccounts({ status }: { status?: CompanionStatus }) {
  return (
    <section className="consoleAccounts">
      <h3>Console accounts</h3>
      {consoles.map(({ name, Icon, account, label, play, action }) => {
        const result = status?.sync && status.library?.enabled.includes(name)
          && !status.library.running && status.library.results[name]?.status;
        const entry = result === "sign-in" ? "Sign in" : label;
        return (
          <div className="consoleRow" key={name}>
            <Icon size={22} aria-hidden="true" />
            <div>
              <strong>{name}</strong>
              <small data-status={result || undefined}>{importState(name, status)}</small>
            </div>
            <div className="consoleLinks">
              {[[account, entry], [play, action]].map(([url, text]) =>
                <a key={url} href={url} aria-label={name + " · " + text} target="_blank" rel="noopener noreferrer">
                  {text} <ArrowUpRight size={14} aria-hidden="true" />
                </a>
              )}
            </div>
          </div>
        );
      })}
      <p className="profileHint">
        {status ? "Sign in here, then choose a console in the companion’s Library tab."
          : "Install the Dropdeck companion to import console games."}{" "}
        Only visible game titles can be imported. For missing games, use <b>Add game</b> in your Library.
      </p>
    </section>
  );
}
