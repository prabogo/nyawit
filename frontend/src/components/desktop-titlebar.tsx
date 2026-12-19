"use client";

import clsx from "clsx";
import Image from "next/image";
import {
  useEffect,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from "react";


type DesktopBridge = NonNullable<Window["nyawit"]>;

const TITLEBAR_HEIGHT = "2.5rem";

const subscribe = () => () => undefined;
const getBridge = (): DesktopBridge | null =>
  typeof window === "undefined" ? null : (window.nyawit ?? null);
const getServerBridge = (): DesktopBridge | null => null;

export function DesktopTitlebar() {
  const bridge = useSyncExternalStore(subscribe, getBridge, getServerBridge);
  const [maximized, setMaximized] = useState(false);

  useEffect(() => {
    if (!bridge) {
      return;
    }

    let active = true;
    document.documentElement.classList.add("desktop-shell");
    document.documentElement.style.setProperty(
      "--nyawit-titlebar-height",
      TITLEBAR_HEIGHT,
    );

    bridge
      .isMaximized()
      .then((value) => {
        if (active) {
          setMaximized(value);
        }
      })
      .catch(() => undefined);

    const unsubscribe = bridge.onMaximizedChange((value) => {
      if (active) {
        setMaximized(value);
      }
    });

    return () => {
      active = false;
      unsubscribe();
      document.documentElement.classList.remove("desktop-shell");
      document.documentElement.style.removeProperty("--nyawit-titlebar-height");
    };
  }, [bridge]);

  if (!bridge) {
    return null;
  }

  const isMac = bridge.platform === "darwin";

  const toggleMaximize = () => {
    void bridge.toggleMaximize().then((value) => setMaximized(value));
  };

  return (
    <header
      className="titlebar-drag fixed inset-x-0 top-0 z-[100] flex h-10 items-center gap-3 border-b border-neutral-200/70 bg-white/80 pr-2 backdrop-blur-xl supports-[backdrop-filter]:bg-white/65 dark:border-white/10 dark:bg-neutral-950/70 dark:supports-[backdrop-filter]:bg-neutral-950/60"
      onDoubleClick={(event) => {
        if (!isMac && event.target === event.currentTarget) {
          toggleMaximize();
        }
      }}
    >
      <div className={clsx("flex items-center gap-2", isMac ? "pl-[76px]" : "pl-3")}>
        <span className="relative flex h-[18px] w-[18px] items-center justify-center overflow-hidden rounded-[5px] ring-1 ring-black/5 dark:ring-white/10">
          <Image
            src="/favicon/favicon.svg"
            alt=""
            width={18}
            height={18}
            className="h-[18px] w-[18px]"
            unoptimized
          />
        </span>
        <span className="text-[11px] font-semibold uppercase tracking-[0.18em] text-neutral-700 dark:text-neutral-200">
          Nyawit
        </span>
        <span className="hidden items-center gap-1 rounded-full border border-neutral-200/80 bg-white/60 px-2 py-px text-[10px] font-medium text-neutral-500 sm:inline-flex dark:border-white/10 dark:bg-white/5 dark:text-neutral-400">
          <span className="h-1 w-1 rounded-full bg-emerald-500" />
          Desktop
        </span>
      </div>

      <div className="h-full flex-1" />

      {isMac ? null : (
        <div className="titlebar-no-drag flex items-center gap-1">
          <WindowButton label="Minimize" onClick={() => void bridge.minimize()}>
            <MinimizeIcon />
          </WindowButton>
          <WindowButton
            label={maximized ? "Restore" : "Maximize"}
            onClick={toggleMaximize}
          >
            <MaximizeIcon maximized={maximized} />
          </WindowButton>
          <WindowButton label="Close" danger onClick={() => void bridge.close()}>
            <CloseIcon />
          </WindowButton>
        </div>
      )}
    </header>
  );
}

function WindowButton({
  label,
  onClick,
  danger = false,
  children,
}: {
  label: string;
  onClick: () => void;
  danger?: boolean;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      onClick={(event) => {
        event.stopPropagation();
        onClick();
      }}
      onDoubleClick={(event) => event.stopPropagation()}
      className={clsx(
        "inline-flex h-8 w-9 items-center justify-center rounded-lg text-neutral-500 outline-none transition-colors duration-150",
        "hover:bg-neutral-900/[0.06] hover:text-neutral-900",
        "focus-visible:ring-2 focus-visible:ring-primary-500/50",
        "dark:text-neutral-400 dark:hover:bg-white/10 dark:hover:text-white",
        danger &&
          "hover:bg-red-500 hover:text-white focus-visible:ring-red-500/50 dark:hover:bg-red-500 dark:hover:text-white",
      )}
    >
      {children}
    </button>
  );
}

function MinimizeIcon() {
  return (
    <svg width="15" height="15" viewBox="0 0 15 15" fill="none" aria-hidden="true">
      <path
        d="M3.5 7.5h8"
        stroke="currentColor"
        strokeWidth="1.4"
        strokeLinecap="round"
      />
    </svg>
  );
}

function MaximizeIcon({ maximized }: { maximized: boolean }) {
  if (maximized) {
    return (
      <svg width="15" height="15" viewBox="0 0 15 15" fill="none" aria-hidden="true">
        <rect
          x="5.25"
          y="2.75"
          width="7"
          height="7"
          rx="1.4"
          stroke="currentColor"
          strokeWidth="1.3"
        />
        <path
          d="M4.25 5.25h-.1A1.4 1.4 0 0 0 2.75 6.65v4.2a1.4 1.4 0 0 0 1.4 1.4h4.2a1.4 1.4 0 0 0 1.4-1.4v-.1"
          stroke="currentColor"
          strokeWidth="1.3"
          strokeLinecap="round"
        />
      </svg>
    );
  }

  return (
    <svg width="15" height="15" viewBox="0 0 15 15" fill="none" aria-hidden="true">
      <rect
        x="3.25"
        y="3.25"
        width="8.5"
        height="8.5"
        rx="1.6"
        stroke="currentColor"
        strokeWidth="1.3"
      />
    </svg>
  );
}

function CloseIcon() {
  return (
    <svg width="15" height="15" viewBox="0 0 15 15" fill="none" aria-hidden="true">
      <path
        d="M4.4 4.4l6.2 6.2M10.6 4.4L4.4 10.6"
        stroke="currentColor"
        strokeWidth="1.4"
        strokeLinecap="round"
      />
    </svg>
  );
}
