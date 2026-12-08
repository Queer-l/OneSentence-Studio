package com.gameforge.core;

import com.fasterxml.jackson.databind.JsonNode;
import com.gameforge.spi.GameTemplate;
import com.gameforge.spi.TemplateDescriptor;
import com.gameforge.spi.TemplateResources;
import com.gameforge.spi.ValidationResult;

import java.nio.charset.StandardCharsets;
import java.util.Base64;

/**
 * 界面创建的自建模板。
 *
 * <p>复用基础模板的 JSON Schema 和校验逻辑，只覆盖 ID、名称、简介；
 * 提供自定义 HTML 时替换渲染结果，否则完全回退到基础模板。
 */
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
        // 没有自定义 HTML 时沿用基础模板的渲染，保证玩法一致。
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
