package dev.agenvas.comicdrama;

import static org.assertj.core.api.Assertions.assertThat;

import java.util.List;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.config.YamlMapFactoryBean;
import org.springframework.core.io.FileSystemResource;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectMapper;

class ComicDramaOpenApiTest {
    private static JsonNode contract;

    @BeforeAll
    static void readContract() {
        var yaml = new YamlMapFactoryBean();
        yaml.setResources(new FileSystemResource("../contracts/openapi.yaml"));
        contract = new ObjectMapper().valueToTree(yaml.getObject());
    }

    @Test
    void videoOnlyTimelineHasAnExplicitProviderAndRevisionBoundMasterDownloads() {
        var schemas = contract.at("/components/schemas");
        assertThat(schemas.at("/ComicDramaClip/properties/kind/enum").valueStream().map(JsonNode::asText))
                .containsExactly("VIDEO");
        assertThat(schemas.at("/ComicDramaEdit/properties/smartMix/type").asText()).isEqualTo("boolean");
        assertThat(schemas.at("/DramaSettings/properties/videoCapabilityId/format").asText()).isEqualTo("uuid");
        assertThat(schemas.at("/DramaSettings/properties/episodeCount/maximum").asInt()).isEqualTo(100);
        assertThat(schemas.at("/DramaSettings/properties/visualMode").isMissingNode()).isTrue();
        assertThat(schemas.at("/DramaQuoteRequest/properties/afterToken/type").asText()).isEqualTo("string");
        assertThat(schemas.at("/DramaMaster/properties/chapters/maxItems").asInt()).isEqualTo(100);
        assertThat(schemas.at("/DramaMaster/properties/chapters/items/properties/pictureAlerts/type/0").asText())
                .isEqualTo("integer");
        assertThat(schemas.at("/DramaMaster/properties/movieStatus/enum").valueStream().map(item -> item.asText()))
                .containsExactly("READY", "BUSY", "INSUFFICIENT_SPACE", "STORAGE_UNAVAILABLE");
        assertThat(schemas.at("/DramaProduction/properties/plannedShots/maximum").asInt()).isEqualTo(60);
        assertThat(schemas.at("/DramaProduction/properties/correcting/type").asText()).isEqualTo("boolean");
        var routes = contract.path("paths");
        for (String suffix : List.of("", ".mp4", ".srt")) {
            var endpoint = routes.path("/api/v1/drama-studio/{projectId}/master" + suffix);
            assertThat(endpoint.path("parameters").valueStream().filter(item -> item.path("required").asBoolean())
                    .map(item -> item.path("name").asText()))
                    .containsExactly("expectedVersion", "expectedProductionVersion");
            assertThat(endpoint.at("/get/responses/409").isObject()).isTrue();
        }
        assertThat(contract.at("/components/schemas/DramaVideoModel/required").valueStream().map(JsonNode::asText))
                .contains("nativeAudio", "shotDurations", "timed", "requiredAudio", "requiredImages");
        var ratio = routes.path("/api/v1/drama-studio/video-models").at("/get/parameters/0");
        assertThat(ratio.path("name").asText()).isEqualTo("aspectRatio");
        assertThat(ratio.at("/schema/default").asText()).isEqualTo("16:9");
        assertThat(ratio.at("/schema/enum").valueStream().map(item -> item.asText())).containsExactly("16:9", "9:16");
    }

    @Test
    void characterPortraitsAreExplicitScopedSelectionsInBothQuoteAndApproval() {
        var schemas = contract.at("/components/schemas");
        for (var name : List.of("DramaControl", "DramaQuoteRequest")) {
            var sources = schemas.path(name).at("/properties/lookSources");
            assertThat(sources.path("minItems").asInt()).isOne();
            assertThat(sources.path("maxItems").asInt()).isEqualTo(8);
            assertThat(sources.path("uniqueItems").asBoolean()).isTrue();
            assertThat(sources.at("/items/$ref").asText()).endsWith("/DramaShotTarget");
            assertThat(schemas.at("/" + name + "/properties/trialTake/$ref").asText()).endsWith("/DramaShotTarget");
        }
        assertThat(schemas.at("/DramaShotTarget/required").valueStream().map(JsonNode::asText))
                .containsExactly("episodeId", "shotId");
        assertThat(schemas.at("/DramaBatchQuote/properties/lookOptions/items/$ref").asText())
                .endsWith("/DramaLookPlan");
        assertThat(schemas.at("/DramaSeries/properties/sample/type").asText()).isEqualTo("boolean");
        assertThat(schemas.at("/DramaControl/properties/initialMusicVersionId/format").asText()).isEqualTo("uuid");
        assertThat(schemas.at("/DramaQuoteRequest/properties").has("initialMusicVersionId")).isFalse();
        assertThat(schemas.at("/DramaProduction/properties/trial/$ref").asText()).endsWith("/DramaTrial");
        assertThat(schemas.at("/DramaTrial/properties/videoVersionId/format").asText()).isEqualTo("uuid");
    }

    @Test
    void storyboardMediaUsesABoundedListOfExactProjectVersions() {
        var filters = contract.path("paths").path("/api/v1/projects/{projectId}/resources").at("/get/parameters");
        var ids = filters.valueStream().filter(p -> p.path("name").asText().equals("versionIds"))
                .findFirst().orElseThrow();
        assertThat(ids.path("explode").asBoolean(true)).isFalse();
        assertThat(ids.at("/schema/items/format").asText()).isEqualTo("uuid");
        assertThat(ids.at("/schema/minItems").asInt()).isOne();
        assertThat(ids.at("/schema/maxItems").asInt()).isEqualTo(100);
        assertThat(ids.at("/schema/uniqueItems").asBoolean()).isTrue();
    }

    @Test
    void productionMetadataIsBackwardCompatibleAndBudgetsUseExactDecimalAmounts() {
        var schemas = contract.at("/components/schemas");
        assertThat(schemas.at("/ComicDramaDocument/properties/budgets/items/$ref").asText())
                .endsWith("/ComicDramaBudget");
        assertThat(schemas.at("/ComicDramaBudget/properties/amount/type").asText()).isEqualTo("string");
        assertThat(schemas.at("/ComicDramaEpisode/properties/reviews/maxItems").asInt()).isEqualTo(5000);
        assertThat(schemas.at("/ComicDramaReview/properties/decision/enum").valueStream().map(JsonNode::asText))
                .containsExactly("ADOPTED", "REJECTED", "REWORK");
        var settings = schemas.at("/ComicDramaOperation/properties/exportSettings");
        assertThat(settings.path("required").valueStream().map(JsonNode::asText))
                .containsExactlyInAnyOrder("resolution", "burnCaptions");
        assertThat(settings.at("/properties/resolution/enum").valueStream().map(JsonNode::asText))
                .containsExactly("720P", "1080P", "2160P");
        assertThat(schemas.at("/ComicDramaOperation/properties/modelId/maxLength").asInt()).isEqualTo(160);
        for (var type : new String[]{"CharacterLook", "CharacterLibraryLook", "ComicDramaScene"}) {
            String key = type.equals("ComicDramaScene") ? "weather" : "ageStage";
            assertThat(schemas.path(type).path("required").valueStream().map(JsonNode::asText)).doesNotContain(key);
            assertThat(schemas.path(type).at("/properties/" + key + "/maxLength").asInt()).isEqualTo(120);
        }
    }

    @Test
    void mutationsHaveExplicitStableCommandsAndTheStatusReadDoesNotSubmitWork() {
        for (String suffix : new String[]{"/sample", "/proposals", "/media", "/exports"}) {
            var endpoint = path(suffix);
            assertThat(endpoint.path("post").at("/responses/409/$ref").asText())
                    .isEqualTo("#/components/responses/Conflict");
            assertThat(endpoint.path("parameters").valueStream()
                    .filter(parameter -> "Idempotency-Key".equals(parameter.path("name").asText())))
                    .singleElement().satisfies(parameter -> {
                        assertThat(parameter.path("required").asBoolean()).isTrue();
                        assertThat(parameter.at("/schema/format").asText()).isEqualTo("uuid");
                    });
        }
        var operation = path("/operations/{operationId}");
        assertThat(operation.has("post")).isFalse();
        assertThat(operation.at("/get/responses/200/content/application~1json/schema/$ref").asText())
                .isEqualTo("#/components/schemas/ComicDramaOperation");
    }

    @Test
    void importedScreenplayOrderIsOptionalAndUsesOneNonnegativeRowCountPerLine() {
        var scene = contract.at("/components/schemas/ComicDramaScene");
        assertThat(scene.path("required").valueStream().map(JsonNode::asText)).doesNotContain("actionRowsBeforeLines");
        var rows = scene.at("/properties/actionRowsBeforeLines");
        assertThat(rows.path("type").asText()).isEqualTo("array");
        assertThat(rows.path("maxItems").asInt()).isEqualTo(200);
        assertThat(rows.at("/items/type").asText()).isEqualTo("integer");
        assertThat(rows.at("/items/minimum").asInt(-1)).isZero();
    }

    @Test
    void optionalAssetNotesPreserveTheRequiredImageVersionAndHaveBoundedAliases() {
        var reference = contract.at("/components/schemas/ComicDramaReference");
        assertThat(reference.path("required").valueStream().map(JsonNode::asText))
                .containsExactly("id", "title", "kind", "versionId");
        assertThat(reference.at("/properties/versionId/format").asText()).isEqualTo("uuid");
        assertThat(reference.at("/properties/title/maxLength").asInt()).isEqualTo(240);
        assertThat(reference.at("/properties/description/maxLength").asInt()).isEqualTo(1_000);
        assertThat(reference.at("/properties/aliases/maxItems").asInt()).isEqualTo(10);
        assertThat(reference.at("/properties/aliases/items/maxLength").asInt()).isEqualTo(80);
        assertThat(reference.at("/properties/aliases/items/type").asText()).isEqualTo("string");
    }

    @Test
    void aMixedTrackAcceptsExactlyOneVisualVersionAndRequiresAnExplicitStillDuration() {
        var shot = contract.at("/components/schemas/VideoCompositionRequest/properties/shots/items");
        assertThat(shot.at("/oneOf/0/required").valueStream().map(JsonNode::asText))
                .containsExactly("videoVersionId");
        assertThat(shot.at("/oneOf/1/required").valueStream().map(JsonNode::asText))
                .containsExactly("imageVersionId", "durationMs");
        assertThat(shot.at("/properties/allowDialogueCarry/type").asText()).isEqualTo("boolean");
        assertThat(shot.at("/properties/requireOriginalAudio/type").asText()).isEqualTo("boolean");
    }

    @Test
    void documentsExplicitCasForResumingAnAcceptedProviderPoll() {
        var resume = path("/operations/{operationId}/resume-poll").path("post");
        var request = resume.at("/requestBody/content/application~1json/schema");
        assertThat(request.path("required").valueStream().map(JsonNode::asText)).containsExactly("expectedTaskVersion");
        assertThat(request.at("/properties/expectedTaskVersion/minimum").asInt()).isEqualTo(1);
        assertThat(resume.at("/responses/409/$ref").asText()).isEqualTo("#/components/responses/Conflict");
        assertThat(
                contract.at("/components/schemas/ComicDramaOperation/properties/pollRecoveryVersion/minimum").asInt())
                .isEqualTo(1);
    }

    @Test
    void documentsPinnedSourceAndCharacterIdentitiesAndTheIndependentBurnOption() {
        var schemas = contract.at("/components/schemas");
        assertThat(schemas.at("/ComicDramaProposalRequest/properties/rangeEnd/minimum").asInt()).isEqualTo(1);
        assertThat(schemas.at("/ComicDramaCharacterLook/required").valueStream().map(JsonNode::asText))
                .containsExactly("characterId", "characterVersion", "lookId");
        assertThat(schemas.at("/ComicDramaExportRequest/properties/burnCaptions/default").asBoolean()).isTrue();
        assertThat(path("/analysis-progress").at("/get/responses/200/content/application~1json/schema/items/$ref")
                .asText())
                .isEqualTo("#/components/schemas/ComicDramaChapterProgress");
        assertThat(schemas.at("/ComicDramaShot/properties/generatedVideoDialogueBasis/type/0").asText())
                .isEqualTo("string");
    }

    @Test
    void productionAndCatalogueHaveTheirOwnScopeAndRequireExplicitMediaApproval() {
        var paths = contract.path("paths");
        var filter = paths.path("/api/v1/drama-studio").at("/get/parameters").valueStream()
                .filter(p -> "productionStatus".equals(p.path("name").asText())).findFirst().orElseThrow();
        assertThat(filter.at("/schema/$ref").asText()).isEqualTo("#/components/schemas/DramaProductionStatus");
        assertThat(contract.at("/components/schemas/DramaProduction/properties/status/$ref"))
                .isEqualTo(filter.at("/schema/$ref"));
        assertThat(contract.at("/components/schemas/DramaProductionStatus/enum").valueStream().map(JsonNode::asText))
                .containsExactlyInAnyOrder("IDLE", "RUNNING", "REVIEW", "AWAITING_APPROVAL", "PAUSED", "BLOCKED",
                        "COMPLETED");
        assertThat(paths.has("/api/v1/projects/{projectId}/comic-drama")).isFalse();
        assertThat(paths.has("/api/v1/drama-studio/{projectId}/episodes/{episodeId}/import-storyboard")).isFalse();
        assertThat(path("/production/media-index").at("/get/operationId").asText()).isEqualTo("getDramaMediaIndex");
        assertThat(contract.at("/components/schemas/DramaMediaIndex/properties").propertyNames())
                .containsExactlyInAnyOrder("runVersion", "settled", "items");
        assertThat(contract.at("/components/schemas/DramaMediaIndex/properties/settled/multipleOf").asInt())
                .isEqualTo(96);
        assertThat(path("/production/quote").at("/post/operationId").asText()).isEqualTo("quoteDramaProduction");
        for (var request : List.of(paths.path("/api/v1/drama-studio"), path("/production"))) {
            assertThat(request.at("/post/parameters/0/name").asText()).isEqualTo("Idempotency-Key");
            assertThat(request.at("/post/parameters/0/required").asBoolean()).isTrue();
            assertThat(request.at("/post/responses/409/$ref").asText()).endsWith("/Conflict");
        }
        var schemas = contract.at("/components/schemas");
        assertThat(schemas.at("/DramaControl/required").valueStream().map(JsonNode::asText))
                .containsExactly("expectedVersion", "expectedProductionVersion", "action");
        assertThat(schemas.at("/DramaControl/properties/action/enum").valueStream().map(JsonNode::asText))
                .containsExactly("NEXT", "REWRITE", "APPROVE", "PAUSE", "RESUME");
        assertThat(schemas.at("/DramaRewrite/properties/instruction/maxLength").asInt()).isEqualTo(360);
        assertThat(schemas.at("/DramaRewrite/properties/shotId/format").asText()).isEqualTo("uuid");
        assertThat(schemas.at("/DramaRewrite/properties/episodeId/format").asText()).isEqualTo("uuid");
        assertThat(schemas.at("/DramaProduction/properties").has("jobs")).isFalse();
        assertThat(schemas.at("/DramaProduction/properties/mediaProgress/maxItems").asInt()).isEqualTo(96);
        assertThat(schemas.at("/DramaMediaProgress/properties").propertyNames()).containsExactlyInAnyOrder(
                "episodeId", "targetId", "kind", "operationId", "resultVersionId", "problem");
        assertThat(schemas.at("/DramaBatchQuote/properties/items/maxItems").asInt()).isEqualTo(96);
        assertThat(schemas.at("/DramaBatchItem/required").valueStream().map(JsonNode::asText))
                .contains("mayDuplicate", "mock");
    }

    private JsonNode path(String suffix) {
        return contract.path("paths").path("/api/v1/drama-studio/{projectId}" + suffix);
    }
}
