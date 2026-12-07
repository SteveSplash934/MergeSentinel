"use client";

import {
  createContext,
  useContext,
  useEffect,
  useState,
  type RefObject,
} from "react";

interface MobileHeaderActionsContextValue {
  actions: React.ReactNode;
  setActions: (node: React.ReactNode) => void;
}

const MobileHeaderActionsContext =
  createContext<MobileHeaderActionsContextValue>({
    actions: null,
    setActions: () => undefined,
  });

export function MobileHeaderActionsProvider({
  children,
}: {
  children: React.ReactNode;
}) {
  const [actions, setActions] = useState<React.ReactNode>(null);
  return (
    <MobileHeaderActionsContext.Provider value={{ actions, setActions }}>
      {children}
    </MobileHeaderActionsContext.Provider>
  );
}

export function useMobileHeaderActions() {
  return useContext(MobileHeaderActionsContext);
}

/**
 * Tracks whether the target element has scrolled past the top of the viewport.
 */
export function useScrolledPast(ref: RefObject<HTMLElement | null>): boolean {
  const [past, setPast] = useState(false);

  useEffect(() => {
    const el = ref.current;
    if (!el || typeof IntersectionObserver === "undefined") return;

    const observer = new IntersectionObserver(
      ([entry]) => {
        setPast(!entry.isIntersecting && entry.boundingClientRect.top < 64);
      },
      { threshold: 0, rootMargin: "-56px 0px 0px 0px" },
    );

    observer.observe(el);
    return () => observer.disconnect();
  }, [ref]);

  return past;
}
