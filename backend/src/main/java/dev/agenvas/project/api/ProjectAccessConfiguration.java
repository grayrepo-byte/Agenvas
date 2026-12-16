package dev.agenvas.project.api;

import dev.agenvas.asset.api.AssetController;
import dev.agenvas.identity.application.AdminPrincipal;
import dev.agenvas.project.application.ProjectService;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import org.springframework.context.annotation.Configuration;
import org.springframework.security.core.Authentication;
import org.springframework.web.method.HandlerMethod;
import org.springframework.web.servlet.HandlerInterceptor;
import org.springframework.web.servlet.HandlerMapping;
import org.springframework.web.servlet.config.annotation.InterceptorRegistry;
import org.springframework.web.servlet.config.annotation.WebMvcConfigurer;

/** Canvas and series share a narrow set of media, event, cast and read endpoints.
 * Execution services retain their separate access for already accepted work and audit.
 */
@Configuration(proxyBeanMethods = false)
public class ProjectAccessConfiguration implements WebMvcConfigurer {
    // Match the resolved MVC route, never a raw path or user-provided prefix. All other routes stay canvas-only.
    private static final String PROJECT_ROOT = "/api/v1/projects/{projectId}";
    private static final Set<String> SHARED_ROUTES = Set.of(
            "GET /events", "GET /resources", "GET /usage", "GET /tasks/{taskId}",
            "POST /tasks/{taskId}/cancel-queued", "POST /artifacts", "GET /artifacts/{artifactId}/versions",
            "POST /assets", "POST /assets/audio", "POST /assets/video",
            "GET /characters", "GET /characters/{characterId}/revisions/{version}", "PUT /characters/{characterId}",
            "POST /characters/{characterId}/preview-change", "POST /characters/{characterId}/archive",
            "GET /video-compositions/capabilities", "POST /video-compositions/preview");
    private final ProjectService projects;

    public ProjectAccessConfiguration(ProjectService projects) {
        this.projects = projects;
    }

    @Override
    public void addInterceptors(InterceptorRegistry registry) {
        registry.addInterceptor(new HandlerInterceptor() {
            @Override
            public boolean preHandle(HttpServletRequest request, HttpServletResponse response, Object handler) {
                Object variables = request.getAttribute(HandlerMapping.URI_TEMPLATE_VARIABLES_ATTRIBUTE);
                if (variables instanceof Map<?, ?> path && path.get("projectId") instanceof String id
                        && request.getUserPrincipal() instanceof Authentication authentication
                        && authentication.getPrincipal() instanceof AdminPrincipal principal) {
                    // Only the root DELETE bypasses visibility so a lost successful response can be replayed.
                    boolean deleteReplay = request.getMethod().equals("DELETE")
                            && handler instanceof HandlerMethod mapped
                            && mapped.getBeanType() == ProjectController.class;
                    UUID projectId;
                    try {
                        projectId = UUID.fromString(id);
                    } catch (IllegalArgumentException invalidId) {
                        return true;
                    } // Let MVC report path validation.
                    if (!deleteReplay) {
                        String pattern = String
                                .valueOf(request.getAttribute(HandlerMapping.BEST_MATCHING_PATTERN_ATTRIBUTE));
                        boolean shared = pattern.startsWith(PROJECT_ROOT)
                                && SHARED_ROUTES
                                        .contains(request.getMethod() + " " + pattern.substring(PROJECT_ROOT.length()));
                        boolean privateAssetRead = handler instanceof HandlerMethod mapped
                                && mapped.getBeanType() == AssetController.class
                                && (request.getMethod().equals("GET") || request.getMethod().equals("HEAD"));
                        if (privateAssetRead)
                            projects.get(principal.userId(), projectId);
                        else if (shared)
                            projects.requireCreativeProject(principal.userId(), projectId);
                        else
                            projects.requireCanvasProject(principal.userId(), projectId);
                    }
                }
                return true;
            }
        }).addPathPatterns("/api/v1/projects/{projectId}", "/api/v1/projects/{projectId}/**");
    }
}
