import { t, useLocale } from "../shared/i18n";
import { QueryClientProvider } from "@tanstack/react-query";
import { lazy, Suspense, useEffect, useState } from "react";
import { BrowserRouter, Navigate, Route, Routes, matchRoutes, useLocation } from "react-router";
import { useVideoStudioDraftStore } from "../features/video-studio/videoStudioDraft";
import { useDramaComposerStore } from "../features/comic-drama/dramaComposerDraft";
import { useImageStudioDraftStore } from "../features/image-studio/imageStudioDraft";
import { createQueryClient } from "./queryClient";
import { PageErrorBoundary } from "./PageErrorBoundary";
import { PageLoadingState } from "../shared/ui/LoadingState";
import "../shared/ui/PageTheme.css";

/** Each route loads only its own screen; React Flow stays out of auth and list bundles. */
const SetupPage = lazy(() => import("../features/auth/SetupPage").then(module => ({ default: module.SetupPage })));
const LoginPage = lazy(() => import("../features/auth/LoginPage").then(module => ({ default: module.LoginPage })));
const SkillsPage = lazy(() => import("../features/skills/SkillsPage").then(module => ({ default: module.SkillsPage })));
const LibraryPage = lazy(() =>
  import("../features/library/LibraryPage").then(module => ({ default: module.LibraryPage })),
);
const ImageStudioPage = lazy(() =>
  import("../features/image-studio/ImageStudioPage").then(module => ({ default: module.ImageStudioPage })),
);
const VideoStudioPage = lazy(() =>
  import("../features/video-studio/VideoStudioPage").then(module => ({ default: module.VideoStudioPage })),
);
const ProjectsPage = lazy(() =>
  import("../features/projects/ProjectsPage").then(module => ({ default: module.ProjectsPage })),
);
const ProjectWorkspacePage = lazy(() =>
  import("../features/canvas/ProjectWorkspacePage").then(module => ({ default: module.ProjectWorkspacePage })),
);
const ComicDramaGallery = lazy(() =>
  import("../features/comic-drama/ComicDramaGallery").then(module => ({ default: module.ComicDramaGallery })),
);
const ComicDramaPage = lazy(() =>
  import("../features/comic-drama/ComicDramaPage").then(module => ({ default: module.ComicDramaPage })),
);
const LlmSettingsPage = lazy(() =>
  import("../features/settings/LlmSettingsPage").then(module => ({ default: module.LlmSettingsPage })),
);
const MediaSettingsPage = lazy(() =>
  import("../features/settings/MediaSettingsPage").then(module => ({ default: module.MediaSettingsPage })),
);
const MediaFunctionSettingsPage = lazy(() =>
  import("../features/settings/MediaFunctionSettingsPage").then(module => ({
    default: module.MediaFunctionSettingsPage,
  })),
);
const StorageSettingsPage = lazy(() =>
  import("../features/settings/StorageSettingsPage").then(module => ({ default: module.StorageSettingsPage })),
);
const DirectorSettingsPage = lazy(() =>
  import("../features/settings/DirectorSettingsPage").then(module => ({ default: module.DirectorSettingsPage })),
);
const SystemSettingsPage = lazy(() =>
  import("../features/settings/SystemSettingsPage").then(module => ({ default: module.SystemSettingsPage })),
);
const CallLogsPage = lazy(() =>
  import("../features/settings/CallLogsPage").then(module => ({ default: module.CallLogsPage })),
);

const SystemLogsPage = lazy(() =>
  import("../features/settings/SystemLogsPage").then(module => ({ default: module.SystemLogsPage })),
);

export function App() {
  return (
    <BrowserRouter>
      <RouteQueryScope />
    </BrowserRouter>
  );
}

/** Crossings into or out of authentication pages get a fresh cache. Ordinary
 * workspace navigation keeps its client; late callbacks retain their old one. */
function RouteQueryScope() {
  const location = useLocation();
  const authentication = matchRoutes([{ path: "/login" }, { path: "/setup" }], location) !== null;
  useEffect(() => {
    if (authentication) {
      useVideoStudioDraftStore.getState().clear();
      useDramaComposerStore.getState().clear();
      useImageStudioDraftStore.getState().clear();
    }
  }, [authentication]);
  return <QueryScopedRoutes key={authentication ? "auth" : "workspace"} />;
}

function QueryScopedRoutes() {
  const [queryClient] = useState(createQueryClient);
  return (
    <QueryClientProvider client={queryClient}>
      <AppRoutes />
    </QueryClientProvider>
  );
}

function AppRoutes() {
  useLocale();
  const location = useLocation();
  return (
    <PageErrorBoundary resetKey={location.pathname}>
      <Suspense fallback={<PageLoadingState label={t("app.pageLoading")} />}>
        <Routes>
          <Route path="/setup" element={<SetupPage />} />
          <Route path="/login" element={<LoginPage />} />
          <Route path="/projects" element={<ProjectsPage />} />
          <Route path="/image-studio" element={<ImageStudioPage />} />
          <Route path="/video-studio" element={<VideoStudioPage />} />
          <Route path="/library" element={<LibraryPage />} />
          <Route path="/skills" element={<SkillsPage />} />
          <Route path="/settings/llm" element={<LlmSettingsPage />} />
          <Route path="/settings/providers" element={<LlmSettingsPage />} />
          <Route path="/settings/storage" element={<StorageSettingsPage />} />
          <Route path="/settings/media" element={<MediaSettingsPage />} />
          <Route path="/settings/functions" element={<MediaFunctionSettingsPage />} />
          <Route path="/settings/director" element={<DirectorSettingsPage />} />
          <Route path="/settings/general" element={<SystemSettingsPage />} />
          <Route path="/settings/logs" element={<SystemLogsPage />} />
          <Route path="/settings/calls" element={<CallLogsPage />} />
          <Route path="/projects/:projectId" element={<ProjectWorkspacePage />} />
          <Route path="/drama-studio" element={<ComicDramaGallery />} />
          <Route path="/drama-studio/:projectId" element={<ComicDramaPage />} />
          <Route path="/" element={<Navigate to="/setup" replace />} />
          <Route path="*" element={<Navigate to="/setup" replace />} />
        </Routes>
      </Suspense>
    </PageErrorBoundary>
  );
}
