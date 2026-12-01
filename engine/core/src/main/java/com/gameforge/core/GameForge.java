package com.gameforge.core;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.node.JsonNodeFactory;
import com.gameforge.spi.ValidationResult;
import com.gameforge.spi.ValidationResult.Issue;
import com.networknt.schema.ValidationMessage;

import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.AtomicMoveNotSupportedException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.StandardCopyOption;
import java.time.Duration;
import java.util.Comparator;
import java.util.List;
import java.util.function.Consumer;

public final class GameForge {
    public enum GenerationStage { OPTIMIZE, GENERATE, LOCAL, EXPORT, MODEL_REQUEST, MODEL_ACCEPTED, MODEL_OUTPUT }

    public record GeneratedGame(String templateId, String title, String htmlPath, List<String> solution) {}

    public static void testModel(EngineConfig config) {
        new OnlineModel(config).testConnection();
    }
    public record TemplateDraft(String name, String description, String defaults) {}

    private final TemplateRegistry registry;
    private final EngineConfig config;
    private final boolean online;

    public GameForge(TemplateRegistry registry, EngineConfig config) {
        this.registry = registry;
        this.config = config;
        online = "online".equals(config.modelMode());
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
        return generate(prompt, templateId, context, null, false, directory);
    }

    public GeneratedGame generate(String prompt, String templateId, List<String> context, JsonNode previousLevel,
                                  boolean keepLevel, Path directory) {
        return generate(prompt, templateId, context, previousLevel, keepLevel, directory, stage -> {});
    }

    public GeneratedGame generate(String prompt, String templateId, List<String> context, JsonNode previousLevel,
                                  boolean keepLevel, Path directory, Consumer<GenerationStage> progress) {
        long deadline = System.nanoTime() + Duration.ofMinutes(10).toNanos();
        if (prompt == null || prompt.isBlank() || prompt.length() > 500) {
            throw new GenerationException("INVALID_PROMPT", "请输入 1 至 500 字的游戏描述。");
        }
        if (templateId == null || templateId.isEmpty()) {
            templateId = BlankTemplate.ID;
        }

        TemplateRegistry.Entry entry = registry.entries().get(templateId);
        if (entry == null) {
            throw new GenerationException("TEMPLATE_NOT_FOUND", "这个模板尚未启用。请刷新模板列表并确认插件已启用。");
        }
        var custom = entry.template() instanceof CustomTemplate template ? template : null;
        if (previousLevel != null && !online) {
            throw new GenerationException("ONLINE_MODEL_REQUIRED", "请先在「我的」启用在线模型，再修改这个版本。");
        }
        var rules = online ? TemplateRules.of(entry.template()) : null;
        String defaults = custom == null ? "" : custom.definition().defaults();
        String referenceHtml = online && previousLevel == null && custom != null && custom.definition().html() != null
                ? custom.definition().html().source() : null;
        if (online) {
            if (previousLevel != null && !previousLevel.path("html").isTextual()) {
                previousLevel = JsonNodeFactory.instance.objectNode()
                        .put("title", previousLevel.path("title").asText(entry.template().descriptor().name()))
                        .put("html", render(entry, previousLevel));
            }
            entry = registry.entries().get(BlankTemplate.ID);
        }
        var descriptor = entry.template().descriptor();
        GenerationModel model = GenerationModel.from(config, progress);
        String optimizedPrompt = prompt.strip();
        if (online) {
            progress.accept(GenerationStage.OPTIMIZE);
            optimizedPrompt = model.optimizePrompt(optimizedPrompt, rules, defaults, context, previousLevel != null);
        }
        progress.accept(online ? GenerationStage.GENERATE : GenerationStage.LOCAL);
        GenerationModel.Repair repair = null;
        for (int attempt = 0; attempt < 2; attempt++) {
            Duration remaining = Duration.ofNanos(deadline - System.nanoTime());
            if (remaining.isNegative() || remaining.isZero()) {
                throw new GenerationException("MODEL_TIMEOUT", "生成已达到 10 分钟时限，请重试。");
            }
            JsonNode level = model.generate(optimizedPrompt, descriptor, rules, defaults, referenceHtml, context,
                    previousLevel, repair, remaining);
            var messages = entry.schema().validate(level);
            if (!messages.isEmpty()) {
                var issues = messages.stream()
                        .sorted(Comparator.comparing(ValidationMessage::getMessage))
                        .limit(8)
                        .map(message -> new Issue(message.getInstanceLocation().toString(), message.getMessage()))
                        .toList();
                if (attempt == 1) {
                    throw new GenerationException("LEVEL_SCHEMA_INVALID", "关卡数据不符合模板结构。", issues);
                }
                repair = new GenerationModel.Repair(level, issues);
                continue;
            }
            ValidationResult result;
            try {
                result = entry.template().validate(level);
            } catch (RuntimeException | LinkageError exception) {
                throw new GenerationException("TEMPLATE_FAILURE", "模板校验关卡时发生错误。");
            }
            if (result.valid()) {
                progress.accept(GenerationStage.EXPORT);
                return export(entry, templateId, level, result, keepLevel, directory);
            }
            repair = new GenerationModel.Repair(level, result.issues());
        }
        if (descriptor.id().equals(BlankTemplate.ID)) {
            throw new GenerationException("INVALID_GAME_HTML", "模型未生成可离线使用的 HTML 游戏。", repair.issues());
        }
        throw new GenerationException("LEVEL_UNSOLVABLE", "关卡无法通过模板的玩法校验。", repair.issues());
    }

    private static GeneratedGame export(TemplateRegistry.Entry entry, String templateId, JsonNode level,
                                        ValidationResult validation, boolean keepLevel, Path directory) {
        var descriptor = entry.template().descriptor();
        String html = render(entry, level);
        if (html == null || html.isBlank() || html.length() > 2_000_000) {
            throw new GenerationException("TEMPLATE_FAILURE", "模板生成的页面为空或体积过大。");
        }
        try {
            Files.createDirectories(directory);
            if (keepLevel) Files.writeString(directory.resolve("game.level.json"), level.toString(), StandardCharsets.UTF_8);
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
        return new GeneratedGame(templateId, level.path("title").asText(descriptor.name()), "game.html", validation.solution());
    }

    private static String render(TemplateRegistry.Entry entry, JsonNode level) {
        try {
            return entry.template().render(level);
        } catch (RuntimeException | LinkageError exception) {
            throw new GenerationException("TEMPLATE_FAILURE", "模板渲染游戏时发生错误。");
        }
    }
}
