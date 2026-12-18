import {
  CircleHelp,
  Info,
  LibraryBig,
  PanelLeftOpen,
  ChevronDown,
  Ellipsis,
  RotateCcw,
  Search,
  Settings,
} from "lucide-react";
import { Link } from "wouter";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";

import { Button } from "@/components/ui/button";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";

import { useCompactHeader } from "@/hooks/use-mobile";
import { FeedbackMenu, FeedbackMenuItems } from "./feedback-menu";

import { WORKSPACES } from "./workspaces";
import { BIN_PATH, TRACE_PATH, useAppRoute } from "./app-routes";
import type { FeedbackKind } from "@/components/help/feedback-dialog";
import { usePanelState } from "./panel-context";
import { useExperimentalFeatures } from "@/state/experimental-features";

const BRAND_FONT_FAMILY =
  'Rockwell, "American Typewriter", "Courier New", ui-serif, serif';

export interface AppHeaderProps {
  panelOpen: boolean;
  onPanelOpenChange: (open: boolean) => void;
  onHelpClick: () => void;
  onFeedbackClick?: (kind: FeedbackKind) => void;
  onStartOver?: () => void;
}

/**
 * The header above every workspace: branding, workspace nav, and the
 * controls that do not belong to any one canvas.
 *
 * WorkspaceLayout owns the panel collapse and restore controls.
 */
export function AppHeader({
  onPanelOpenChange,
  onHelpClick,
  onFeedbackClick,
  onStartOver,
}: AppHeaderProps): JSX.Element {
  const compactHeader = useCompactHeader();
  const route = useAppRoute();
  const isAbout = route === "about";
  const { traceEntry, requestLibrary, dialogFocus, dialogs } = usePanelState();
  const trigger = (name: string) => document.querySelector<HTMLElement>(`[data-header-action="${compactHeader ? "menu" : name}"]`);
  const help = () => { dialogFocus.remember(trigger("help")); onHelpClick(); };
  const settings = () => { dialogFocus.remember(trigger("settings")); setSettingsOpen(true); };
  const feedback = (kind: FeedbackKind) => { dialogFocus.remember(trigger("feedback")); onFeedbackClick?.(kind); };
  const search = () => dialogs.present("search", trigger("search"));
  const { enabled: experimentalEnabled, setSettingsOpen } = useExperimentalFeatures();
  const isBinRoute = route === "bin" || route === "fixture";
  const currentWorkspace = WORKSPACES.find(workspace =>
    workspace.path === (isBinRoute ? BIN_PATH : route === "trace" ? TRACE_PATH : undefined));
  const routeLabel = currentWorkspace?.label
    ?? (route === "help" ? "Help" : route === "feedback" ? "Feedback" : isAbout ? "About" : "Menu");

  return (
    <>
      <div className="flex shrink-0 items-center">
        <div className="flex gap-2 [align-items:last_baseline]">
          <Link
            href="/"
            aria-label="Pocketry.xyz home"
            className="flex shrink-0 items-baseline rounded-md border-2 border-[#d97514] bg-[#151a20] px-2.5 max-[26.5rem]:px-1.5 max-[19rem]:px-1 py-1.5 leading-none text-[#e38225] shadow-[inset_0_0_0_2px_#080c10,inset_0_0_0_3px_#2b333d] transition-colors hover:border-[#ed8a27] hover:text-[#f0983e] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
          >
            <span
              className="translate-y-px text-base max-[26.5rem]:text-sm max-[26.5rem]:leading-none font-semibold leading-none tracking-[-0.015em]"
              style={{
                fontFamily: BRAND_FONT_FAMILY,
                textShadow: "0 -1px 0 #080c10, 0 1px 0 rgb(255 158 54 / 0.15)",
              }}
            >
              Pocketry
            </span>
            <span className="translate-y-px font-sans text-xs font-normal leading-none text-slate-400">.xyz</span>
          </Link>
          <span
            className="max-[25rem]:hidden md:max-[50rem]:hidden text-[10px] italic text-muted-foreground/80"
            style={{ fontFamily: BRAND_FONT_FAMILY }}
          >
            by
          </span>
        </div>
        <img
          src="/sugarcreek-research-logo.png"
          alt="Sugarcreek Research, LLC"
          width={32}
          height={32}
          className="h-8 w-8 shrink-0 object-contain dark:invert max-[25rem]:hidden md:max-[50rem]:hidden"
        />
      </div>

      <nav className={cn("items-center gap-1 ml-4 max-[56.25rem]:ml-0 max-[56.25rem]:[&>*]:px-1", compactHeader ? "hidden" : "flex")} aria-label="Workspaces">
        {WORKSPACES.map((workspace) => (
          <WorkspaceLink key={workspace.path} path={workspace.path} isActive={currentWorkspace?.path === workspace.path}>
            <workspace.icon className="h-4 w-4" aria-hidden />
            {workspace.label}
          </WorkspaceLink>
        ))}
        <button type="button" onClick={event => requestLibrary(event.currentTarget)} aria-haspopup="dialog"
          className="flex items-center gap-1.5 rounded-md px-2.5 py-1.5 text-sm text-muted-foreground transition-colors hover:bg-accent/50 hover:text-foreground">
          <LibraryBig className="h-4 w-4" aria-hidden />Library
        </button>
        <a href="/samples/" target="_blank" rel="noopener noreferrer" className="rounded-md px-2.5 py-1.5 whitespace-nowrap text-sm text-muted-foreground transition-colors hover:bg-accent/50 hover:text-foreground">
          Browse samples <span aria-hidden>↗</span><span className="sr-only"> (opens in a new tab)</span>
        </a>
      </nav>

      <div className={cn("ml-auto items-center gap-1 max-[21rem]:gap-0", compactHeader ? "flex" : "hidden")}>
        <button type="button" onClick={event => requestLibrary(event.currentTarget)} aria-haspopup="dialog"
          className="flex min-h-11 min-w-11 shrink-0 items-center justify-center gap-1 rounded-md px-1.5 text-xs font-medium hover:bg-accent">
          <LibraryBig className="h-4 w-4 min-[19rem]:max-[22rem]:hidden" aria-hidden />
          <span className="max-[19rem]:sr-only">Library</span>
        </button>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button variant="ghost" className="h-11 min-w-11 gap-1 px-2 max-[26.5rem]:px-1 max-[26.5rem]:text-xs" aria-label={`Workspace: ${routeLabel}`}>
              <span className="max-[19rem]:sr-only">{routeLabel}</span><ChevronDown className="h-4 w-4" aria-hidden />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            {WORKSPACES.map(workspace => <DropdownMenuItem key={workspace.path} asChild className="min-h-11">
              <Link href={workspace.path} aria-current={currentWorkspace?.path === workspace.path ? "page" : undefined} onClick={() => onPanelOpenChange(false)}>
                <workspace.icon className="mr-2 h-4 w-4" aria-hidden />{workspace.label}
              </Link>
            </DropdownMenuItem>)}
            <DropdownMenuItem asChild className="min-h-11">
              <a href="/samples/" target="_blank" rel="noopener noreferrer">Browse samples <span aria-hidden>↗</span><span className="sr-only"> (opens in a new tab)</span></a>
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
        {/* Dialogs launched here own the pointer lock and subsequent focus. */}
        <DropdownMenu modal={false}>
          <DropdownMenuTrigger asChild><Button variant="ghost" className="h-11 w-11 p-0" data-header-action="menu" aria-label="More options"><Ellipsis className="h-5 w-5" /></Button></DropdownMenuTrigger>
          <DropdownMenuContent align="end" onCloseAutoFocus={event => {
            if (document.querySelector('[role="dialog"][data-state="open"]')) event.preventDefault();
          }}>
            <DropdownMenuItem className="min-h-11" onSelect={search}><Search className="mr-2 h-4 w-4" />Find tools and settings</DropdownMenuItem>
            {!isBinRoute && currentWorkspace && traceEntry === "continue" && <DropdownMenuItem className="min-h-11" onSelect={() => onPanelOpenChange(true)}><PanelLeftOpen className="mr-2 h-4 w-4" />All properties</DropdownMenuItem>}
            <DropdownMenuItem className="min-h-11" onSelect={settings}><Settings className="mr-2 h-4 w-4" />App settings{experimentalEnabled && <span className="ml-auto pl-3 text-xs text-muted-foreground">Experimental on</span>}</DropdownMenuItem>
            <DropdownMenuItem className="min-h-11" onSelect={help}><CircleHelp className="mr-2 h-4 w-4" />Help</DropdownMenuItem>
            <DropdownMenuItem asChild className="min-h-11"><Link href="/about"><Info className="mr-2 h-4 w-4" />About Pocketry</Link></DropdownMenuItem>
            <FeedbackMenuItems onFeedbackClick={onFeedbackClick && feedback} />
            {onStartOver && <><DropdownMenuSeparator /><DropdownMenuItem className="min-h-11" onSelect={onStartOver}><RotateCcw className="mr-2 h-4 w-4" />New photo</DropdownMenuItem></>}
          </DropdownMenuContent>
        </DropdownMenu>
      </div>

      <div className={cn("ml-auto shrink-0 items-center gap-1", compactHeader ? "hidden" : "flex")}>
        <Button variant="ghost" size="sm" data-header-action="search" onClick={search} aria-haspopup="dialog" aria-keyshortcuts="Meta+K Control+K">
          <Search className="h-4 w-4 min-[56.25rem]:mr-1" aria-hidden /><span className="max-[56.25rem]:sr-only">Search</span>
        </Button>
        <Tooltip>
          <TooltipTrigger asChild>
            <Button
              variant="ghost"
              size="icon"
              aria-label={experimentalEnabled ? "App settings (experimental features enabled)" : "App settings"}
              data-header-action="settings" onClick={settings}
              className="relative"
            >
              <Settings className="h-4 w-4" aria-hidden="true" />
              {experimentalEnabled && <span aria-hidden="true" className="absolute right-1.5 top-1.5 h-1.5 w-1.5 rounded-full bg-amber-500" />}
            </Button>
          </TooltipTrigger>
          <TooltipContent>{experimentalEnabled ? "App settings · experimental features on" : "App settings"}</TooltipContent>
        </Tooltip>

        <Tooltip>
          <TooltipTrigger asChild>
            <Button asChild variant={isAbout ? "secondary" : "ghost"} size="icon">
              <Link href="/about" aria-label="About Pocketry" aria-current={isAbout ? "page" : undefined}>
                <Info className="h-4 w-4" aria-hidden="true" />
              </Link>
            </Button>
          </TooltipTrigger>
          <TooltipContent>About, licenses, and related projects</TooltipContent>
        </Tooltip>

        <Tooltip>
          <TooltipTrigger asChild>
            <Button
              variant="ghost"
              size="icon"
              data-header-action="help" onClick={help}
              aria-label="Help"
            >
              <CircleHelp className="h-4 w-4" />
            </Button>
          </TooltipTrigger>
          <TooltipContent>How to use Pocketry</TooltipContent>
        </Tooltip>

        <FeedbackMenu onFeedbackClick={onFeedbackClick && feedback} />
      </div>
    </>
  );
}

function WorkspaceLink({
  path,
  children,
  isActive,
}: {
  path: string;
  children: React.ReactNode;
  isActive: boolean;
}): JSX.Element {
  return (
    <Link
      href={path}
      aria-current={isActive ? "page" : undefined}
      className={cn(
        "flex items-center gap-1.5 rounded-md px-2.5 py-1.5 text-sm transition-colors",
        isActive
          ? "bg-accent text-accent-foreground"
          : "text-muted-foreground hover:bg-accent/50 hover:text-foreground",
      )}
    >
      {children}
    </Link>
  );
}
