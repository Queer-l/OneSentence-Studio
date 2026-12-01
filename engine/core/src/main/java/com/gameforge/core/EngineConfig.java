package com.gameforge.core;

import com.fasterxml.jackson.annotation.JsonIgnoreProperties;
import com.fasterxml.jackson.databind.ObjectMapper;
import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.List;

@JsonIgnoreProperties({"modelProfiles", "activeModelProfileId"})
public record EngineConfig(String modelMode, String modelBaseUrl, String modelName,
                           List<String> enabledPlugins, String modelFormat,
                           List<CustomTemplateDefinition> customTemplates, boolean useExactModelUrl) {
    public record CustomTemplateDefinition(String id, String name, String description, String baseId,
                                           String defaults, TemplateHtml html, byte[] cover) {}

    public record TemplateHtml(String name, String source) {}

    public EngineConfig {
        modelMode = modelMode == null ? "mock" : modelMode;
        modelFormat = modelFormat == null ? "openai" : modelFormat;
        enabledPlugins = enabledPlugins == null ? List.of() : List.copyOf(enabledPlugins);
        customTemplates = customTemplates == null ? List.of() : List.copyOf(customTemplates);
        if (!List.of("mock", "online").contains(modelMode)) {
            throw new GenerationException("CONFIG_INVALID", "modelMode 必须是 mock 或 online。");
        }
        if (!List.of("openai", "responses", "anthropic").contains(modelFormat)) {
            throw new GenerationException("CONFIG_INVALID", "模型接口格式无效。");
        }
    }

    public static EngineConfig load(Path home) {
        Path config = home.resolve("config.json");
        if (!Files.exists(config)) {
            return new EngineConfig("mock", null, null, List.of(), "openai", List.of(), false);
        }
        try {
            return new ObjectMapper().readValue(config.toFile(), EngineConfig.class);
        } catch (IOException exception) {
            throw new GenerationException("CONFIG_INVALID", "无法读取配置，请检查 config.json。");
        }
    }
}
