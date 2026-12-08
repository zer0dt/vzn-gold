'use client'

import { useEffect, useRef, type ReactNode } from "react";
import Link from 'next/link';
import { usePathname } from 'next/navigation';


// Import client components
import NetworkStatsPanel from "./NetworkStatsPanel";
import SidebarNavigation from "./SidebarNavigation";
import HeaderActions from "./HeaderActions";
import MobileAppBar from "./MobileAppBar";
// Kept available in ./FloatingProfileButton if we want to switch back to the floating profile FAB
import { VznGoldBarLogo } from "./VznGoldBarLogo";
import { GoldDripOverlay, type GoldDripHandle } from "./GoldDripOverlay";

// Routes that render edge-to-edge without the app chrome (sidebars / FAB).
const STANDALONE_ROUTE_PREFIXES = ['/tree'];

const SharedLayout = ({ children }: { children: ReactNode }) => {
  const pathname = usePathname();
  const logoButtonRef = useRef<HTMLButtonElement | null>(null);
  const goldDripRef = useRef<GoldDripHandle | null>(null);
  const isHomePage = pathname === '/';
  const isStandalone = STANDALONE_ROUTE_PREFIXES.some((prefix) =>
    pathname === prefix || pathname?.startsWith(`${prefix}/`)
  );

  useEffect(() => {
    const win = window as Window & {
      ReactNativeWebView?: { postMessage?: unknown };
      CWI?: unknown;
    };
    const ua = navigator.userAgent || "";
    const isBsvBrowser =
      (typeof win.ReactNativeWebView === "object" &&
        win.ReactNativeWebView !== null &&
        typeof win.ReactNativeWebView.postMessage === "function") ||
      (typeof win.CWI === "object" && win.CWI !== null) ||
      /bsv\s*browser|metanet/i.test(ua);

    if (isBsvBrowser) {
      document.documentElement.dataset.bsvBrowser = "true";
    }
  }, []);

  const handleLogoClick = () => {
    const rect = logoButtonRef.current?.getBoundingClientRect();
    if (rect) {
      goldDripRef.current?.trigger(rect);
    }
  };

  if (isStandalone) {
    return <>{children}</>;
  }

  return (
    <>

      <div className="relative z-10 flex min-h-dvh lg:min-h-screen">
        <div className="max-w-7xl mx-auto w-full flex">
          {/* Left sidebar - starts below beta banner */}
          <aside className="hidden lg:block w-[275px] min-w-[275px] sticky top-0 self-start h-dvh">
            <div className="h-full px-4 pt-2 pb-4">
              <div className="sm:px-3 py-0 mt-2 mr-2 flex justify-center">
                {isHomePage ? (
                  <button
                    ref={logoButtonRef}
                    type="button"
                    onClick={handleLogoClick}
                    className="inline-block cursor-pointer hover:opacity-90 hover:scale-[1.02] active:scale-[0.99] transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-400/60 rounded-lg"
                    aria-label="Drip gold from VZN.gold logo"
                  >
                    <VznGoldBarLogo className="h-16 w-auto" />
                  </button>
                ) : (
                  <Link href="/" className="inline-block hover:opacity-90 hover:scale-[1.02] transition-all" aria-label="VZN.gold Home">
                    <VznGoldBarLogo className="h-16 w-auto" />
                  </Link>
                )}
              </div>
              <SidebarNavigation />
            </div>
          </aside>

          {/* Main content - with fixed width on desktop */}
          <main className="flex-1 pb-[var(--vzn-mobile-main-pb)] lg:pb-0 lg:pt-0 lg:w-[600px] lg:min-w-[600px] lg:max-w-[600px] lg:ml-6 min-w-0">
            {/* No wrapper elements - let Feed component handle its own sticky header */}
            {children}
          </main>

          {/* Right sidebar - starts below beta banner */}
          <aside className="hidden xl:block w-[350px] min-w-[350px] sticky top-0 self-start h-dvh">
            <div className="h-full p-4">
              <div className="mb-6 flex justify-end">
                <HeaderActions />
              </div>
              <NetworkStatsPanel />
            </div>
          </aside>
        </div >
      </div >

      {/* Mobile App Bar — fixed bottom with safe-area (plus extra lift only inside BSV Browser WebView) */}
      <div className="fixed inset-x-0 z-[100] lg:hidden bottom-[var(--vzn-mobile-bar-bottom)] px-3 pointer-events-none">
        <MobileAppBar />
      </div>

      <GoldDripOverlay ref={goldDripRef} />
    </>
  );
};

export default SharedLayout;
