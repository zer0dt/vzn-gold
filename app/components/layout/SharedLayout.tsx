'use client'

import { useEffect, type ReactNode } from "react";
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { ActiveLocksProvider } from '@/app/contexts/ActiveLocksContext';


// Import client components
import NetworkStatsPanel from "./NetworkStatsPanel";
import SidebarNavigation from "./SidebarNavigation";
import HeaderActions from "./HeaderActions";
import MobileAppBar from "./MobileAppBar";
// Kept available in ./FloatingProfileButton if we want to switch back to the floating profile FAB
import { HomeLogoButton, VznGoldBarLogo } from "./VznGoldBarLogo";

// Routes that render edge-to-edge without the app chrome (sidebars / FAB).
const STANDALONE_ROUTE_PREFIXES = ['/tree'];

const SharedLayout = ({ children }: { children: ReactNode }) => {
  const pathname = usePathname();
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

  if (isStandalone) {
    return <>{children}</>;
  }

  return (
    <ActiveLocksProvider>
      <div className="relative z-10 flex min-h-dvh lg:min-h-screen">
        <div className="max-w-7xl mx-auto w-full flex">
          {/* Left sidebar - starts below beta banner */}
          <aside className="hidden lg:block w-[275px] min-w-[275px] sticky top-0 self-start h-dvh">
            <div className="h-full px-4 pt-2 pb-4">
              <div className="sm:px-3 py-0 mt-2 mr-2 flex justify-center">
                {isHomePage ? (
                  <HomeLogoButton />
                ) : (
                  <Link href="/" className="inline-block shrink-0 hover:opacity-90 hover:scale-[1.02] transition-all" aria-label="VZN.gold Home">
                    <VznGoldBarLogo />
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
    </ActiveLocksProvider>
  );
};

export default SharedLayout;
