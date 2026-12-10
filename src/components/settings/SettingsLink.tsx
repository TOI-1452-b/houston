"use client";
// A link into the settings modal over the current page: `/news?settings=news.rules`. Middle-click
// and "open in new tab" work (real href); a plain click opens the modal without a page change.
import { Suspense } from "react";
import { usePathname, useSearchParams } from "next/navigation";
import { openSettings, settingsNav, urlWithSettings } from "./settings-nav";

export function useSettingsHref(target: string): string {
  const pathname = usePathname();
  const search = useSearchParams();
  return urlWithSettings(pathname, search.toString(), target);
}

type Props = { to: string } & Omit<React.AnchorHTMLAttributes<HTMLAnchorElement>, "href">;

function Anchor({ to, href, children, onClick, ...rest }: Props & { href: string }) {
  return (
    <a
      {...rest}
      href={href}
      data-settings-nav=""
      onClick={(e) => {
        onClick?.(e);
        if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
        e.preventDefault();
        if (!new URLSearchParams(location.search).has("settings")) settingsNav.opener = e.currentTarget;
        openSettings(to);
      }}
    >
      {children}
    </a>
  );
}

function WithSearch(props: Props) {
  return <Anchor {...props} href={useSettingsHref(props.to)} />;
}

// Suspense keeps statically rendered pages buildable (useSearchParams bails out of prerendering);
// the fallback href drops the page's other query params until hydration.
export function SettingsLink(props: Props) {
  const pathname = usePathname();
  return (
    <Suspense fallback={<Anchor {...props} href={urlWithSettings(pathname, "", props.to)} />}>
      <WithSearch {...props} />
    </Suspense>
  );
}
