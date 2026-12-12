package dev.agenvas.comicdrama;

import static org.assertj.core.api.Assertions.assertThat;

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
    void productionMetadataIsBackwardCompatibleAndBudgetsUseExactDecimalAmounts() {
        var schemas = contract.at("/components/schemas");
        assertThat(schemas.at("/ComicDramaDocument/properties/budgets/items/$ref").asText())
                .endsWith("/ComicDramaBudget");
        assertThat(schemas.at("/ComicDramaBudget/properties/amount/type").asText()).isEqualTo("string");
        assertThat(schemas.at("/ComicDramaEpisode/properties/reviews/maxItems").asInt()).isEqualTo(5000);
        assertThat(schemas.at("/ComicDramaReview/properties/decision/enum").valueStream().map(JsonNode::asText))
                .containsExactly("ADOPTED", "REJECTED", "REWORK");
        assertThat(schemas.at("/ComicDramaOperation/properties/modelId/maxLength").asInt()).isEqualTo(160);
        for (var type : new String[]{"CharacterLook", "CharacterLibraryLook", "ComicDramaScene"}) {
            String key = type.equals("ComicDramaScene") ? "weather" : "ageStage";
            assertThat(schemas.path(type).path("required").valueStream().map(JsonNode::asText)).doesNotContain(key);
            assertThat(schemas.path(type).at("/properties/" + key + "/maxLength").asInt()).isEqualTo(120);
        }
    }

    @Test
    void mutationsHaveExplicitStableCommandsAndTheStatusReadDoesNotSubmitWork() {
        for (String suffix : new String[]{"/sample", "/proposals", "/media", "/exports",
                "/episodes/{episodeId}/import-storyboard"}) {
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

    private JsonNode path(String suffix) {
        return contract.path("paths").path("/api/v1/projects/{projectId}/comic-drama" + suffix);
    }
}
