import type { Metadata, Viewport } from "next";
import { Plus_Jakarta_Sans } from "next/font/google";
import { Providers } from "@/components/Providers";
import { LaunchSplash } from "@/components/pwa/LaunchSplash";
import { PwaRuntime } from "@/components/pwa/PwaRuntime";
import { site } from "@/lib/site";
import "./globals.css";

const jakarta = Plus_Jakarta_Sans({
  variable: "--font-jakarta",
  subsets: ["latin"],
  display: "swap",
});

export const metadata: Metadata = {
  metadataBase: new URL(process.env.APP_URL ?? "http://localhost:3000"),
  title: {
    default: `${site.name} – AI-Powered Footwear Retail Intelligence`,
    template: `%s · ${site.name}`,
  },
  description: site.description,
  applicationName: site.name,
  appleWebApp: { capable: true, title: site.name, statusBarStyle: "default" },
  formatDetection: { telephone: false },
  keywords: ["footwear POS", "shoe store billing", "size-wise inventory", "retail analytics", "footwear retail software"],
  openGraph: {
    title: `${site.name} – ${site.tagline}`,
    description: site.description,
    type: "website",
    siteName: site.name,
  },
  twitter: {
    card: "summary_large_image",
    title: `${site.name} – ${site.tagline}`,
    description: site.description,
  },
};

export const viewport: Viewport = {
  themeColor: "#e7f2ec",
};

/**
 * Runs before first paint:
 * - `js`: JavaScript is available (used by the hero intro).
 * - `pwa` / `ss-splash`: running as the installed app; the launch screen
 *   plays once per app session, and its image is preloaded only then.
 * - keeps the browser's install prompt for the in-app "Install" option.
 */
const BOOT_SCRIPT = `(function(){var d=document.documentElement;d.classList.add('js');
try{if(matchMedia('(display-mode: standalone)').matches||navigator.standalone===true){d.classList.add('pwa');
if(!sessionStorage.getItem('ss-launched')){sessionStorage.setItem('ss-launched','1');d.classList.add('ss-splash');
var l=document.createElement('link');l.rel='preload';l.as='image';l.href='/pwa/launch-mark.webp';document.head.appendChild(l);}}}catch(e){}
addEventListener('beforeinstallprompt',function(e){e.preventDefault();window.__ssInstallEvent=e;dispatchEvent(new Event('ss-installable'));});
addEventListener('appinstalled',function(){window.__ssInstallEvent=null;});})();`;

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    // The boot script adds classes before first paint; suppressHydrationWarning covers them.
    <html lang="en" className={jakarta.variable} data-scroll-behavior="smooth" suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: BOOT_SCRIPT }} />
      </head>
      <body className="min-h-dvh">
        <LaunchSplash />
        <a
          href="#main"
          className="sr-only focus:not-sr-only focus:fixed focus:top-3 focus:start-3 focus:z-70 focus:rounded-full focus:bg-forest-900 focus:px-4 focus:py-2 focus:text-sm focus:font-semibold focus:text-white"
        >
          Skip to content
        </a>
        <Providers>{children}</Providers>
        <PwaRuntime />
      </body>
    </html>
  );
}
