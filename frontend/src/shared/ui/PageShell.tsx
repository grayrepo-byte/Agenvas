import {
  BookOpen,
  Cube,
  FilmStrip,
  FilmSlate,
  FolderSimple,
  GearSix,
  HardDrives,
  ImageSquare,
  ListMagnifyingGlass,
  PlugsConnected,
  Robot,
  SidebarSimple,
  SignOut,
  SlidersHorizontal,
  TerminalWindow,
  UserCircle,
} from "@/shared/ui/icons";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef, type ReactNode } from "react";
import { useDramaComposerStore } from "../../features/comic-drama/dramaComposerDraft";
import { useImageStudioDraftStore } from "../../features/image-studio/imageStudioDraft";
import { useVideoStudioDraftStore } from "../../features/video-studio/videoStudioDraft";
import { useCanvasStore } from "../../features/canvas/canvasStore";
import { Link, Navigate, useLocation, useMatch, useNavigate } from "react-router";
import { HTTP_STATUS, ApiError, getCurrentUser, logout } from "../api/client";
import { t, useLocale } from "../i18n";
import { LanguageSelect } from "../i18n/LanguageSelect";
import { BrandLogo } from "./BrandLogo";
import { PageLoadingState } from "./LoadingState";
import { Notice } from "./PagePrimitives";
import "./PageShell.css";
import { useNavigationStore } from "./navigationStore";
import { Button } from "./primitives/button";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "./primitives/tooltip";
import { pressFeedback } from "./pressFeedback";
import { cn } from "../lib/utils";
import "./SettingsWorkspace.css";

const NAVIGATION = [
  {
    to: "/projects",
    get label() {
      return t("common.project");
    },
    icon: FolderSimple,
  },
  {
    to: "/drama-studio",
    get label() {
      return t("comicDrama.menu");
    },
    icon: FilmSlate,
  },
  {
    to: "/image-studio",
    get label() {
      return t("imageStudio.title");
    },
    icon: ImageSquare,
  },
  {
    to: "/video-studio",
    get label() {
      return t("videoStudio.title");
    },
    icon: FilmStrip,
  },
  {
    to: "/library",
    get label() {
      return t("common.asset");
    },
    icon: Cube,
  },
  {
    to: "/skills",
    get label() {
      return t("skills.title");
    },
    icon: BookOpen,
  },
  {
    to: "/settings/director",
    get label() {
      return t("settings.director.title");
    },
    icon: Robot,
  },
  {
    to: "/settings/providers",
    get label() {
      return t("settings.providerTitle");
    },
    icon: PlugsConnected,
  },
  {
    to: "/settings/media",
    get label() {
      return t("ui.pageShell.mediaSettings");
    },
    icon: FilmStrip,
  },
  {
    to: "/settings/functions",
    get label() {
      return t("media.functions.title");
    },
    icon: SlidersHorizontal,
  },
  {
    to: "/settings/storage",
    get label() {
      return t("settings.storage.title");
    },
    icon: HardDrives,
  },
  {
    to: "/settings/calls",
    get label() {
      return t("common.callLogs");
    },
    icon: ListMagnifyingGlass,
  },
  {
    to: "/settings/logs",
    get label() {
      return t("settings.systemLogs.title");
    },
    icon: TerminalWindow,
  },
  {
    to: "/settings/general",
    get label() {
      return t("common.systemSettings");
    },
    icon: GearSix,
  },
] as const;

/** Settings retain the same destinations and collapse state as the workspace. */
const SETTINGS_GROUPS = [
  {
    label: "ui.pageShell.workspace",
    paths: ["/projects", "/drama-studio", "/image-studio", "/video-studio", "/library", "/skills"],
  },
  {
    label: "settings.workspace.configuration",
    paths: ["/settings/director", "/settings/providers", "/settings/media", "/settings/functions", "/settings/storage"],
  },
  { label: "settings.workspace.observability", paths: ["/settings/calls", "/settings/logs"] },
  { label: "settings.workspace.preferences", paths: ["/settings/general"] },
] as const;

/** Sidebar row hierarchy and collapse motion adapt Beautiful UI SidebarNav; all navigation is real. */
export function PageShell({
  title,
  description,
  actions,
  children,
}: {
  title: string;
  description?: ReactNode;
  actions?: ReactNode;
  children: ReactNode;
}) {
  const locale = useLocale();
  const collapsed = useNavigationStore(state => state.collapsed);
  const toggleNavigation = useNavigationStore(state => state.toggle);
  const location = useLocation();
  const navigation = useRef<HTMLElement>(null);
  const isImageStudio = !!useMatch("/image-studio");
  const isVideoStudio = !!useMatch("/video-studio");
  const isComicEditor = !!useMatch("/drama-studio/:projectId");
  const isComicDrama = !!useMatch("/drama-studio");
  const path = location.pathname.replace(/\/+$/, "");
  const activePath = path === "/settings/llm" ? "/settings/providers" : path;
  const isSettings = activePath.startsWith("/settings/");
  const navigationPath = activePath;
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const session = useQuery({ queryKey: ["auth", "me"], queryFn: getCurrentUser, retry: false });
  const signOut = useMutation({
    mutationFn: logout,
    onSuccess: () => {
      useCanvasStore.getState().clearTextGenerationDrafts();
      useCanvasStore.getState().clearMediaRunIntents();
      useDramaComposerStore.getState().clear();
      useImageStudioDraftStore.getState().clear();
      useVideoStudioDraftStore.getState().clear();
      queryClient.clear();
      navigate("/login", { replace: true });
    },
  });
  // A section change inside a project only updates the query, preserving the editor scroll position.
  useEffect(() => {
    if (document.documentElement.scrollTop > 0 || document.body.scrollTop > 0) {
      window.scrollTo({ top: 0, left: 0, behavior: "instant" });
    }
  }, [activePath, session.data?.id]);
  // Reveal the active destination in either sidebar direction, including after translation changes.
  useEffect(() => {
    navigation.current
      ?.querySelector("[aria-current]")
      ?.scrollIntoView({ block: "nearest", inline: "nearest", behavior: "instant" });
  }, [activePath, session.data?.id, locale]);

  if (session.error instanceof ApiError && session.error.status === HTTP_STATUS.UNAUTHORIZED) {
    return <Navigate to="/login" replace />;
  }
  if (session.isPending) return <PageLoadingState label={t("ui.pageShell.sessionLoading")} />;
  const sessionError = (
    <Notice
      tone="danger"
      title={session.data ? t("ui.pageShell.sessionRefreshFailed") : t("ui.pageShell.sessionUnavailable")}
    >
      <p>{session.data ? t("ui.pageShell.sessionRetryHint") : t("ui.pageShell.connectionRetryHint")}</p>
      <Button variant="outline" type="button" loading={session.isFetching} onClick={() => void session.refetch()}>
        {session.isFetching ? t("common.retrying") : t("ui.pageShell.reconnect")}
      </Button>
    </Notice>
  );
  // A failed background refresh must not unmount forms and discard their drafts.
  if (!session.data) return <main className="app-page app-page-loading">{sessionError}</main>;

  if (isImageStudio || isVideoStudio || isComicEditor) {
    return (
      <div
        className={cn(
          "app-page app-shell",
          isComicEditor
            ? "app-shell--drama-editor"
            : isVideoStudio
              ? "app-shell--video-studio"
              : "app-shell--image-studio",
        )}
      >
        <a className="app-skip-link" href="#page-content">
          {t("ui.pageShell.skipToContent")}
        </a>
        <main className="app-page-main" id="page-content" tabIndex={-1}>
          {session.isError ? sessionError : null}
          {children}
        </main>
      </div>
    );
  }

  const activeItem = NAVIGATION.find(item => item.to === activePath);
  const PageIcon = activeItem?.icon ?? GearSix;
  const toggleLabel = collapsed ? t("ui.pageShell.expandNavigation") : t("ui.pageShell.collapseNavigation");
  const signOutLabel = signOut.isPending ? t("ui.pageShell.signingOut") : t("ui.pageShell.signOut");
  const navigationItem = ({ to, label, icon: Icon }: (typeof NAVIGATION)[number]) => {
    const link = (
      <Link
        {...pressFeedback}
        key={to}
        to={to}
        className={cn("app-nav-item", navigationPath === to && "is-active")}
        aria-current={activePath === to ? "page" : navigationPath === to ? "location" : undefined}
        aria-label={label}
        title={collapsed ? undefined : label}
      >
        <Icon size={18} weight={navigationPath === to ? "duotone" : "regular"} aria-hidden />
        <span className="app-sidebar-copy">{label}</span>
      </Link>
    );
    if (!collapsed) return link;
    return (
      <Tooltip key={to}>
        <TooltipTrigger asChild>{link}</TooltipTrigger>
        <TooltipContent side="right" sideOffset={10}>
          {label}
        </TooltipContent>
      </Tooltip>
    );
  };
  return (
    <div
      className={cn(
        "app-page app-shell app-shell--studio",
        collapsed && "app-shell--collapsed",
        isSettings && "app-shell--settings",
        isComicDrama && "app-shell--comic-drama",
      )}
    >
      <a className="app-skip-link" href="#page-content">
        {t("ui.pageShell.skipToContent")}
      </a>
      <TooltipProvider delayDuration={350}>
        <aside className="app-sidebar" aria-label={t("ui.pageShell.sidebar")}>
          <div className="app-sidebar-brand">
            <Link to="/projects" aria-label={t("ui.pageShell.homeLabel")}>
              <BrandLogo className="app-brand-horizontal" decorative />
              <BrandLogo variant="square" className="app-brand-square" decorative />
            </Link>
            <Tooltip>
              <TooltipTrigger asChild>
                <Button
                  variant="ghost"
                  size="icon-sm"
                  className="app-sidebar-toggle"
                  type="button"
                  aria-label={toggleLabel}
                  aria-expanded={!collapsed}
                  aria-controls="app-navigation"
                  onClick={toggleNavigation}
                >
                  <SidebarSimple size={18} aria-hidden />
                </Button>
              </TooltipTrigger>
              <TooltipContent side="right" sideOffset={10}>
                {toggleLabel}
              </TooltipContent>
            </Tooltip>
          </div>
          <nav ref={navigation} id="app-navigation" aria-label={t("ui.pageShell.mainNavigation")}>
            {SETTINGS_GROUPS.map(group => (
              <div className="settings-nav-group" key={group.label}>
                <span className="app-sidebar-section app-sidebar-copy">{t(group.label)}</span>
                {NAVIGATION.filter(item => (group.paths as readonly string[]).includes(item.to)).map(navigationItem)}
              </div>
            ))}
          </nav>
          <div className="app-sidebar-footer">
            <LanguageSelect compact={collapsed} />
            <div className="app-user">
              <UserCircle size={23} weight="duotone" aria-hidden />
              <div className="app-sidebar-copy">
                <strong>{session.data.loginName}</strong>
                <span>{t("ui.pageShell.adminLabel")}</span>
              </div>
            </div>
            <Tooltip>
              <TooltipTrigger asChild>
                <Button
                  variant="ghost"
                  size="icon"
                  className="app-nav-item"
                  type="button"
                  loading={signOut.isPending}
                  onClick={() => signOut.mutate()}
                  aria-label={signOutLabel}
                >
                  <SignOut size={18} aria-hidden />
                </Button>
              </TooltipTrigger>
              <TooltipContent side="right" sideOffset={10}>
                {signOutLabel}
              </TooltipContent>
            </Tooltip>
          </div>
        </aside>
      </TooltipProvider>
      <main className="app-page-main" id="page-content" tabIndex={-1}>
        <header className="app-page-header">
          <div>
            <h1 className="settings-page-heading">
              <PageIcon size={24} weight="duotone" aria-hidden />
              {title}
            </h1>
            {description ? <p className="app-page-description">{description}</p> : null}
          </div>
          {actions ? <div className="ui-form-actions">{actions}</div> : null}
        </header>
        {session.isError ? sessionError : null}
        {signOut.error ? <Notice tone="danger">{t("ui.pageShell.signOutFailed")}</Notice> : null}
        <div className="app-page-content">{children}</div>
      </main>
    </div>
  );
}
