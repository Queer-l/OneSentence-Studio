package com.gameforge.core;

import com.fasterxml.jackson.databind.JsonNode;
import com.gameforge.spi.ValidationResult;
import com.gameforge.spi.ValidationResult.Issue;
import com.networknt.schema.ValidationMessage;

import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.AtomicMoveNotSupportedException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.StandardCopyOption;
import java.util.Comparator;
import java.util.List;

public final class GameForge {
    public record GeneratedGame(String templateId, String title, String htmlPath, List<String> solution) {}

    public static void testModel(EngineConfig config) {
        new OnlineModel(config).testConnection();
    }
    public record TemplateDraft(String name, String description, String defaults) {}

    private final TemplateRegistry registry;
    private final GenerationModel model;

    public GameForge(TemplateRegistry registry, EngineConfig config) {
        this.registry = registry;
        model = GenerationModel.from(config);
    }

    public static TemplateDraft describeTemplate(EngineConfig config, EngineConfig.TemplateHtml html) {
        if (!config.modelMode().equals("online")) {
            throw new GenerationException("ONLINE_MODEL_REQUIRED", "请先启用在线模型。");
        }
        if (html == null || html.name() == null || html.name().isBlank() || html.name().length() > 255
                || html.source() == null || html.source().isBlank()
                || html.source().getBytes(StandardCharsets.UTF_8).length > 256 * 1024) {
            throw new GenerationException("INVALID_TEMPLATE_HTML", "请选择非空且不超过 256 KB 的 HTML 文件。");
        }
        return new OnlineModel(config).describeTemplate(html);
    }

    public GeneratedGame generate(String prompt, String templateId, Path directory) {
        return generate(prompt, templateId, List.of(), directory);
    }

    public GeneratedGame generate(String prompt, String templateId, List<String> context, Path directory) {
        if (prompt == null || prompt.isBlank() || prompt.length() > 500) {
            throw new GenerationException("INVALID_PROMPT", "请输入 1 至 500 字的游戏描述。");
        }
        if (templateId == null || templateId.isEmpty()) {
            templateId = BlankTemplate.ID;
        }

        TemplateRegistry.Entry entry = registry.entries().get(templateId);
        if (entry == null) {
            throw new GenerationException("TEMPLATE_NOT_FOUND", "这个模板尚未启用。请检查配置后重启应用。");
        }
        var custom = entry.template() instanceof CustomTemplate template ? template : null;
        var descriptor = custom == null ? entry.template().descriptor() : custom.base().descriptor();
        String defaults = custom == null ? "" : custom.definition().defaults();
        List<Issue> issues = List.of();
        for (int attempt = 0; attempt < 2; attempt++) {
            JsonNode level = model.generate(prompt.strip(), descriptor, defaults, context, issues);
            var messages = entry.schema().validate(level);
            if (!messages.isEmpty()) {
                issues = messages.stream()
                        .sorted(Comparator.comparing(ValidationMessage::getMessage))
                        .limit(8)
                        .map(message -> new Issue(message.getInstanceLocation().toString(), message.getMessage()))
                        .toList();
                if (attempt == 1) {
                    throw new GenerationException("LEVEL_SCHEMA_INVALID", "关卡数据不符合模板结构。", issues);
                }
                continue;
            }
            ValidationResult result;
            try {
                result = entry.template().validate(level);
            } catch (RuntimeException | LinkageError exception) {
                throw new GenerationException("TEMPLATE_FAILURE", "模板校验关卡时发生错误。");
            }
            if (result.valid()) {
                return export(entry, level, result, directory);
            }
            issues = result.issues();
        }
        if (descriptor.id().equals(BlankTemplate.ID)) {
            throw new GenerationException("INVALID_GAME_HTML", "模型未生成完整的 HTML 游戏。", issues);
        }
        throw new GenerationException("LEVEL_UNSOLVABLE", "关卡无法通过模板的玩法校验。", issues);
    }

    private static GeneratedGame export(TemplateRegistry.Entry entry, JsonNode level, ValidationResult validation, Path directory) {
        var descriptor = entry.template().descriptor();
        String html;
        try {
            html = entry.template().render(level);
        } catch (RuntimeException | LinkageError exception) {
            throw new GenerationException("TEMPLATE_FAILURE", "模板渲染游戏时发生错误。");
        }
        if (html == null || html.isBlank() || html.length() > 2_000_000) {
            throw new GenerationException("TEMPLATE_FAILURE", "模板生成的页面为空或体积过大。");
        }
        try {
            Files.createDirectories(directory);
            Path temporary = Files.createTempFile(directory, "game-", ".tmp");
            Path file = directory.resolve("game.html");
            try {
                Files.writeString(temporary, html, StandardCharsets.UTF_8);
                try {
                    Files.move(temporary, file, StandardCopyOption.ATOMIC_MOVE, StandardCopyOption.REPLACE_EXISTING);
                } catch (AtomicMoveNotSupportedException exception) {
                    Files.move(temporary, file, StandardCopyOption.REPLACE_EXISTING);
                }
            } finally {
                Files.deleteIfExists(temporary);
            }
        } catch (IOException exception) {
            throw new GenerationException("EXPORT_FAILED", "无法写入游戏文件。");
        }
        return new GeneratedGame(descriptor.id(), level.path("title").asText(descriptor.name()), "game.html", validation.solution());
    }
}
