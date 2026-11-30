package com.gameforge.arcade;

import com.fasterxml.jackson.databind.JsonNode;
import com.gameforge.spi.GameTemplate;
import com.gameforge.spi.TemplateDescriptor;
import com.gameforge.spi.TemplateResources;
import com.gameforge.spi.ValidationResult;

import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.util.Base64;
import java.util.List;

public final class ArcadeTemplate implements GameTemplate {
    private final JsonNode definition = TemplateResources.json(ArcadeTemplate.class, "/arcade/definition.json");

    @Override
    public TemplateDescriptor descriptor() {
        return new TemplateDescriptor(field("id"), field("name"), field("description"), 1, 1,
                definition.get("schema"), field("examplePrompt"), definition.get("example"), List.of(field("name")));
    }

    @Override
    public GenerationGuide generationGuide() {
        return new GenerationGuide(field("gameplay"), field("winCondition"), field("validation"), field("promptHint"));
    }

    @Override
    public ValidationResult validate(JsonNode level) {
        if (level.path("title").asText().isBlank() || level.path("theme").asText().isBlank()) {
            return ValidationResult.rejected("$", "标题和场景不能为空白字符。");
        }
        return ValidationResult.solved(List.of());
    }

    @Override
    public String render(JsonNode level) {
        String encoded = Base64.getEncoder().encodeToString(level.toString().getBytes(StandardCharsets.UTF_8));
        return resource("shell.html").replace("__LEVEL_BASE64__", encoded).replace("__PLAY__", resource("play.js"));
    }

    private String field(String key) {
        return definition.path(key).asText();
    }

    private static String resource(String name) {
        try (var source = ArcadeTemplate.class.getResourceAsStream("/arcade/" + name)) {
            if (source == null) throw new IllegalStateException("找不到小游戏资源 " + name);
            return new String(source.readAllBytes(), StandardCharsets.UTF_8);
        } catch (IOException exception) {
            throw new IllegalStateException("无法读取小游戏资源 " + name, exception);
        }
    }
}
