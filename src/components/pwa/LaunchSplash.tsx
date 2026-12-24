/**
 * Launch screen for the installed app. Always in the HTML but shown only when
 * the inline script in the root layout marks a fresh standalone launch
 * (`html.ss-splash`): browser tabs never display it, and its image is lazy so
 * they never download it either. It plays once per app session, entirely in
 * CSS so it starts before any JavaScript, and fades out on its own.
 */
export function LaunchSplash() {
  return (
    <div className="launch-splash" aria-hidden="true">
      <div className="launch-splash-glow" />
      <div className="launch-splash-stage">
        <div className="launch-splash-mark">
          {/* eslint-disable-next-line @next/next/no-img-element -- must render before hydration, without the image optimizer */}
          <img src="/pwa/launch-mark.webp" alt="" width={560} height={237} loading="lazy" decoding="async" />
          <span className="launch-splash-scan" />
        </div>
        <p className="launch-splash-word">
          Sole<span>Sync</span>
        </p>
        <svg className="launch-splash-pulse" viewBox="0 0 160 24" fill="none">
          <path d="M0 12H56l5-8 6 16 6-18 6 20 5-10h76" />
        </svg>
      </div>
    </div>
  );
}
