import { useId, useLayoutEffect, useRef, useState, type KeyboardEvent } from "react";
import { createPortal } from "react-dom";
import { Check, ChevronDown } from "lucide-react";
import "./select.css";

type Props = {
  label: string;
  value: string;
  options: (string | string[])[];
  onChange: (value: string) => void;
  compact?: boolean;
};

const normalize = (text: string) => text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();

// A top-layer popover can extend past a scrolling toolbar or native dialog.
function position(trigger: HTMLElement, menu: HTMLElement) {
  const rect = trigger.getBoundingClientRect();
  const view = window.visualViewport;
  const left = (view?.offsetLeft ?? 0) + 10;
  const top = (view?.offsetTop ?? 0) + 10;
  const width = (view?.width ?? document.documentElement.clientWidth) - 20;
  const height = (view?.height ?? window.innerHeight) - 20;
  const above = rect.top - top - 6;
  const below = top + height - rect.bottom - 6;
  menu.style.maxWidth = width + "px";
  menu.style.minWidth = Math.min(width, Math.max(180, rect.width)) + "px";
  const up = below < Math.min(320, menu.scrollHeight + 2) && above > below;
  menu.dataset.side = up ? "above" : "below";
  menu.style.maxHeight = Math.min(320, Math.max(above, below)) + "px";
  menu.style.left = Math.max(left, Math.min(rect.left, left + width - menu.offsetWidth)) + "px";
  menu.style.top = (up ? rect.top - 6 - menu.offsetHeight : rect.bottom + 6) + "px";
}

export function Select({ label, value, options, onChange, compact }: Props) {
  const id = useId();
  const trigger = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  const search = useRef({ text: "", at: 0 });
  const [active, setActive] = useState<number | null>(null);
  const rows = options.map((item) => typeof item === "string" ? [item, item] : item);
  const selected = rows.findIndex(([key]) => key === value);
  const index = Math.min(active ?? Math.max(selected, 0), rows.length - 1);
  const open = active !== null && index >= 0;
  const current = rows[selected]?.[1] ?? (compact ? label : value || label);

  useLayoutEffect(() => {
    if (!open) return;
    const button = trigger.current!;
    const list = menu.current!;
    list.showPopover?.();
    const place = () => position(button, list);
    const outside = (event: Event) => {
      const node = event.target as Node;
      if (!list.contains(node) && !button.contains(node)) setActive(null);
    };
    const scroll = (event: Event) => {
      if (event.target !== list) place();
    };
    place();
    const observer = new IntersectionObserver(([entry]) => {
      if (!entry.isIntersecting) setActive(null);
    });
    observer.observe(button);
    document.addEventListener("pointerdown", outside, true);
    document.addEventListener("focusin", outside, true);
    document.addEventListener("scroll", scroll, true);
    window.addEventListener("resize", place);
    window.visualViewport?.addEventListener("resize", place);
    return () => {
      observer.disconnect();
      document.removeEventListener("pointerdown", outside, true);
      document.removeEventListener("focusin", outside, true);
      document.removeEventListener("scroll", scroll, true);
      window.removeEventListener("resize", place);
      window.visualViewport?.removeEventListener("resize", place);
      search.current.text = "";
    };
  }, [open, rows.length]);

  useLayoutEffect(() => {
    if (!open) return;
    const list = menu.current!;
    const option = list.children[index] as HTMLElement;
    const top = option.offsetTop - 5;
    const bottom = option.offsetTop + option.offsetHeight + 5;
    if (top < list.scrollTop) list.scrollTop = top;
    else if (bottom > list.scrollTop + list.clientHeight) list.scrollTop = bottom - list.clientHeight;
  }, [open, index]);

  function choose(i: number) {
    setActive(null);
    trigger.current?.focus({ preventScroll: true });
    if (i !== selected) onChange(rows[i][0]);
  }

  function keydown(event: KeyboardEvent<HTMLButtonElement>) {
    if (event.metaKey || event.ctrlKey || event.nativeEvent.isComposing) return;
    const key = event.key;
    if (key === "Tab") {
      setActive(null);
      return;
    }
    if (key === "Escape" && open) {
      event.stopPropagation();
      setActive(null);
    } else if (key === "Enter" || key === " ") {
      if (open) choose(index);
      else setActive(index);
    } else if (key === "ArrowDown" || key === "ArrowUp") {
      const step = key === "ArrowDown" ? 1 : -1;
      setActive(open ? (index + step + rows.length) % rows.length : index);
    } else if (key === "Home" || key === "End") {
      setActive(key === "Home" ? 0 : rows.length - 1);
    } else if (key.length === 1 && !event.altKey) {
      const time = Date.now();
      const char = normalize(key);
      const previous = time - search.current.at < 700 ? search.current.text : "";
      const text = previous === char ? char : previous + char;
      search.current = { text, at: time };
      // Repeated characters cycle matches. Region codes work alongside country names.
      for (let i = 0; i < rows.length; i++) {
        const n = (index + i + (text.length === 1 && (open || selected >= 0) ? 1 : 0)) % rows.length;
        const [code, name] = rows[n];
        if (normalize(name).startsWith(text) || (/^[A-Z]{2}$/.test(code) && code.toLowerCase() === text)) {
          setActive(n);
          break;
        }
      }
    } else return;
    event.preventDefault();
  }

  const list = open && (
    <div
      className="ddOptions"
      ref={menu}
      popover="manual"
      role="listbox"
      id={id}
      aria-label={label}
      onMouseDown={(event) => event.preventDefault()}
    >
      {rows.map(([key, name], i) => (
        <div
          role="option"
          key={key}
          id={id + "-" + i}
          aria-selected={i === selected}
          data-active={i === index || undefined}
          onPointerMove={(event) => {
            if (event.pointerType === "mouse" && i !== index) setActive(i);
          }}
          onClick={() => choose(i)}
        >
          <span>{name}</span>
          {key !== name && /^[A-Z]{2}$/.test(key) && <small>{key}</small>}
          {selected === i && <Check size={16} aria-hidden="true" />}
        </div>
      ))}
    </div>
  );
  return (
    <div className={compact ? "ddCompact" : "field"}>
      {!compact && <span>{label}</span>}
      <button
        type="button"
        className={compact ? "chip extra ddTrigger" : "ddTrigger"}
        data-selected={compact && selected >= 0 || undefined}
        role="combobox"
        ref={trigger}
        aria-label={label}
        aria-expanded={open}
        aria-controls={open ? id : undefined}
        aria-activedescendant={open ? id + "-" + index : undefined}
        disabled={!rows.length}
        onClick={(event) => {
          event.currentTarget.focus({ preventScroll: true });
          setActive(open ? null : index);
        }}
        onKeyDown={keydown}
      >
        <span>{current}</span>
        <ChevronDown size={compact ? 15 : 16} aria-hidden="true" />
      </button>
      {list && !menu.current?.showPopover && !("showPopover" in HTMLElement.prototype)
        ? createPortal(list, trigger.current?.closest("dialog") || document.body)
        : list}
    </div>
  );
}
