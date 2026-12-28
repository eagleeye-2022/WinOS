"use client";

import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { RotateCcw } from "lucide-react";
import { cn } from "@/lib/utils";
import {
  NAV_MODULES,
  SWITCHER_MODULE_IDS,
  resolveNavModule,
  toUrlKey,
  type NavModule,
} from "@/lib/navigation/modules";
import { useNavigationStore } from "@/stores/navigation-store";

const SWITCHER_MODULES = NAV_MODULES.filter((m) => SWITCHER_MODULE_IDS.includes(m.id));

interface ModuleSwitcherProps {
  access?: Record<string, boolean>;
  isManager?: boolean;
}

export function ModuleSwitcher({ access, isManager }: ModuleSwitcherProps) {
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const router = useRouter();
  const lastUrls = useNavigationStore((s) => s.modules);
  const resetModule = useNavigationStore((s) => s.resetModule);

  const visibleModules = SWITCHER_MODULES.filter(
    // Managers-only modules (Setu, Ledger) can be switched off per manager; the others never are for them.
    (m) => {
      const on = !access || access[m.moduleKey] !== false;
      return m.managersOnly ? isManager && on : isManager || on;
    }
  );
  const activeModuleId = resolveNavModule(pathname, searchParams);
  const activeModule = NAV_MODULES.find((m) => m.id === activeModuleId);
  const currentUrl = toUrlKey(pathname, searchParams);

  const goHome = (m: NavModule) => {
    resetModule(m.id);
    router.push(m.homeHref);
  };

  const handleSelect = (m: NavModule) => {
    // Clicking the module you're already in acts as its "Home" — back to the default view.
    if (m.id === activeModuleId) {
      if (currentUrl !== m.homeHref) goHome(m);
      return;
    }
    // Otherwise return to wherever the user left off in that module (in-memory, this tab only).
    router.push(lastUrls[m.id]?.lastUrl ?? m.homeHref);
  };

  const canReset = Boolean(activeModule) && currentUrl !== activeModule?.homeHref;

  return (
    <div className="flex items-center gap-1">
      {/* Glass capsule (reference shape/spacing) coloured with the app's theme tokens. */}
      <nav
        aria-label="Modules"
        className="flex items-center gap-0.5 rounded-full border border-border bg-muted/70 p-1.5 backdrop-blur-xl select-none [box-shadow:inset_0_1px_0_rgba(255,255,255,0.08),0_16px_40px_-24px_rgba(0,0,0,0.35)]"
      >
        {visibleModules.map((m) => {
          const isActive = m.id === activeModuleId;
          return (
            <button
              key={m.id}
              type="button"
              onClick={() => handleSelect(m)}
              title={isActive ? `${m.label} home` : m.label}
              aria-current={isActive ? "page" : undefined}
              className={cn(
                "flex items-center gap-1.5 rounded-full px-4 py-1.5 text-[0.8125rem] font-medium whitespace-nowrap transition-colors duration-200 cursor-pointer select-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50",
                isActive
                  ? "bg-background text-primary shadow-[inset_0_1px_0_rgba(255,255,255,0.18),0_1px_2px_rgba(0,0,0,0.08)]"
                  : "text-muted-foreground hover:bg-foreground/[0.05] hover:text-foreground"
              )}
            >
              {m.logo && (
                // eslint-disable-next-line @next/next/no-img-element -- tiny static SVG, no optimisation needed
                <img src={m.logo} alt="" aria-hidden className="h-[18px] w-[18px] shrink-0 object-contain" />
              )}
              <span>{m.label}</span>
            </button>
          );
        })}
      </nav>
      {canReset && activeModule && (
        <button
          type="button"
          onClick={() => goHome(activeModule)}
          aria-label="Reset view"
          title={`Reset view — back to ${activeModule.label} home`}
          className="flex h-7 w-7 items-center justify-center rounded-full text-muted-foreground hover:bg-accent hover:text-foreground transition-colors cursor-pointer"
        >
          <RotateCcw size={13} />
        </button>
      )}
    </div>
  );
}
