package com.gameforge.core;

import com.fasterxml.jackson.databind.JsonNode;
import com.gameforge.spi.GameTemplate;
import com.gameforge.spi.TemplateDescriptor;
import com.gameforge.spi.TemplateResources;
import com.gameforge.spi.ValidationResult;

import java.nio.charset.StandardCharsets;
import java.util.Base64;

record CustomTemplate(EngineConfig.CustomTemplateDefinition definition, GameTemplate base) implements GameTemplate {
    @Override
    public TemplateDescriptor descriptor() {
        var source = base.descriptor();
        return new TemplateDescriptor(definition.id(), definition.name(), definition.description(),
                source.apiVersion(), source.schemaVersion(), source.schema(), source.examplePrompt(),
                source.exampleLevel(), source.keywords());
    }

    @Override
    public GenerationGuide generationGuide() {
        return base.generationGuide();
    }

    @Override
    public ValidationResult validate(JsonNode level) {
        return base.validate(level);
    }

    @Override
    public String render(JsonNode level) {
        if (definition.html() == null) {
            return base.render(level);
        }
        String encodedLevel = Base64.getEncoder().encodeToString(level.toString().getBytes(StandardCharsets.UTF_8));
        String dataScript = """
                <script>
                window.gameForgeLevel = JSON.parse(new TextDecoder().decode(
                  Uint8Array.from(atob("%s"), character => character.charCodeAt(0))));
                </script>
                """.formatted(encodedLevel);
        String html = TemplateResources.bindHtml(definition.html().source(), encodedLevel);
        return BlankTemplate.sandbox(level.path("title").asText(definition.name()), html, dataScript);
    }
}
