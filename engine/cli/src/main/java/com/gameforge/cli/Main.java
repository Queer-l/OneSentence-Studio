package com.gameforge.cli;

import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ObjectNode;
import com.gameforge.core.EngineConfig;
import com.gameforge.core.GameForge;
import com.gameforge.core.GenerationException;
import com.gameforge.core.TemplateRegistry;
import com.gameforge.core.TemplatePluginPackage;
import com.gameforge.core.TemplateRules;

import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Path;
import java.util.List;
import java.util.ArrayList;

public final class Main {
    private static final ObjectMapper JSON = new ObjectMapper();

    private Main() {}

    public static void main(String[] args) throws IOException {
        ObjectNode response;
        try {
            response = run(args);
        } catch (GenerationException exception) {
            response = error(exception.code(), exception.getMessage());
            response.set("issues", JSON.valueToTree(exception.issues()));
        } catch (JsonProcessingException exception) {
            response = error("INVALID_REQUEST", "请求必须是一个 UTF-8 JSON 对象。");
        } catch (IOException exception) {
            response = error("INVALID_REQUEST", "无法读取请求。");
        } catch (RuntimeException exception) {
            System.err.println(exception.getClass().getSimpleName() + ": " + exception.getMessage());
            response = error("ENGINE_FAILURE", "生成引擎发生了意外错误。");
        }
        System.out.write(JSON.writeValueAsBytes(response));
        System.out.write('\n');
    }

    private static ObjectNode run(String[] args) throws IOException {
        if (args.length != 4 || !args[0].equals("--home") || !args[2].equals("--out")) {
            throw new GenerationException("INVALID_REQUEST", "用法为 --home <运行目录> --out <输出目录>。");
        }
        int maximumPackageRequest = 4 * 1024 * 1024;
        byte[] input = System.in.readNBytes(maximumPackageRequest + 1);
        if (input.length > maximumPackageRequest) {
            throw new GenerationException("INVALID_REQUEST", "请求超过大小限制。");
        }
        Path home = Path.of(args[1]).toAbsolutePath().normalize();
        JsonNode request = JSON.reader().with(com.fasterxml.jackson.databind.DeserializationFeature.FAIL_ON_TRAILING_TOKENS)
                .readTree(new String(input, StandardCharsets.UTF_8));
        if (request == null || !request.isObject()) {
            throw new GenerationException("INVALID_REQUEST", "请求必须是一个 JSON 对象。");
        }

        String action = request.path("action").asText();
        boolean revision = action.equals("generate") && request.has("previousLevel");
        boolean packaging = List.of("packageTemplate", "repackageTemplate").contains(action);
        int limit = packaging ? maximumPackageRequest : (revision || action.equals("describeTemplate") ? 2 * 1024 * 1024 : 16_384);
        if (input.length > limit) {
            throw new GenerationException("INVALID_REQUEST", "请求超过大小限制。");
        }
        Path plugins = home.resolve("plugins");
        Path output = Path.of(args[3]).toAbsolutePath().normalize();
        if (action.equals("testModel")) {
            var model = new EngineConfig("online", string(request, "modelBaseUrl", false),
                    string(request, "modelName", false), List.of(), string(request, "format", false), List.of(),
                    request.path("useExactModelUrl").asBoolean(false));
            GameForge.testModel(model);
            return JSON.createObjectNode().put("ok", true);
        }
        if (action.equals("repackageTemplate") || action.equals("readTemplateCover")) {
            String filename = string(request, "filename", false);
            if (!filename.matches("(?i)[^/\\\\:*?\"<>|\\p{Cntrl}]+\\.jar")) {
                throw new GenerationException("INVALID_TEMPLATE", "插件文件名无效。");
            }
            if (action.equals("readTemplateCover")) {
                var cover = TemplatePluginPackage.readCover(plugins.resolve(filename));
                return JSON.createObjectNode().put("ok", true).put("mime", cover.mime()).put("bytes", cover.bytes());
            }
            var fields = request.path("definition");
            var html = JSON.treeToValue(fields.get("html"), EngineConfig.TemplateHtml.class);
            var cover = JSON.treeToValue(fields.get("cover"), byte[].class);
            TemplatePluginPackage.rewrite(plugins.resolve(filename), output, string(fields, "name", false),
                    string(fields, "description", false), string(fields, "defaults", false), html,
                    request.path("keepHtml").asBoolean(false), cover, request.path("keepCover").asBoolean(cover == null));
            return JSON.createObjectNode().put("ok", true).put("filename", filename);
        }
        EngineConfig config = EngineConfig.load(home);
        if (action.equals("describeTemplate")) {
            var html = JSON.treeToValue(request.get("html"), EngineConfig.TemplateHtml.class);
            var draft = GameForge.describeTemplate(config, html);
            return JSON.createObjectNode().put("ok", true).set("draft", JSON.valueToTree(draft));
        }
        try (TemplateRegistry registry = new TemplateRegistry(home, config)) {
            return switch (action) {
                case "listTemplates" -> list(registry, config, plugins);
                case "packageTemplate" -> {
                    var definition = JSON.treeToValue(request.get("definition"), EngineConfig.CustomTemplateDefinition.class);
                    String filename = TemplatePluginPackage.write(registry, definition, plugins, output);
                    yield JSON.createObjectNode().put("ok", true).put("filename", filename);
                }
                case "generate" -> {
                    String prompt = string(request, "prompt", false);
                    String templateId = string(request, "templateId", true);
                    JsonNode previousLevel = request.get("previousLevel");
                    if (previousLevel != null && (!previousLevel.isObject()
                            || !previousLevel.path("html").isTextual() || previousLevel.path("html").asText().isBlank())) {
                        throw new GenerationException("INVALID_REVISION", "续改需要提供原版本的 HTML。");
                    }
                    var result = new GameForge(registry, config).generate(prompt, templateId, context(request),
                            previousLevel, output,
                            stage -> System.err.println("GAMEFORGE_PROGRESS " + stage.name()),
                            delta -> {
                                if (request.path("streamOutput").asBoolean(false)) {
                                    System.err.writeBytes(("GAMEFORGE_MODEL_DELTA " + JSON.getNodeFactory()
                                            .textNode(delta) + "\n").getBytes(StandardCharsets.UTF_8));
                                }
                            });
                    ObjectNode value = JSON.valueToTree(result);
                    value.put("ok", true).put("modelMode", config.modelMode()).put("needsHtml", !result.chat());
                    yield value;
                }
                default -> throw new GenerationException("INVALID_REQUEST", "未知操作。");
            };
        }
    }

    private static ObjectNode list(TemplateRegistry registry, EngineConfig config, Path plugins) throws IOException {
        var result = JSON.createObjectNode().put("ok", true).put("modelMode", config.modelMode());
        var templates = result.putArray("templates");
        for (var entry : registry.entries().values()) {
            var template = entry.template().descriptor();
            var item = templates.addObject().put("id", template.id()).put("name", template.name())
                    .put("description", template.description()).put("examplePrompt", template.examplePrompt());
            var guide = entry.template().generationGuide();
            if (guide != null) {
                item.set("generationGuide", JSON.valueToTree(guide));
            }
            var rules = TemplateRules.of(entry.template());
            if (rules != null) item.set("templateRules", JSON.valueToTree(rules));
            if (entry.pluginFile() != null) {
                item.put("pluginFile", entry.pluginFile());
            }
            var custom = entry.customDefinition();
            if (custom != null) item.put("defaults", custom.defaults());
            if (custom != null && entry.pluginFile() != null) {
                item.put("baseName", entry.baseName());
                if (custom.html() != null) item.put("htmlName", custom.html().name());
            }
        }
        templates.addObject().put("id", "chat").put("name", "对话模式")
                .put("description", "与模型自由对话。模型会判断本次输入是否需要生成游戏：需要时生成 HTML，否则只回复对话。")
                .put("examplePrompt", "你好，请介绍你能做什么。")
                .put("chat", true).put("onlineOnly", true);
        result.set("warnings", JSON.valueToTree(registry.warnings()));
        result.set("packages", JSON.valueToTree(TemplatePluginPackage.list(plugins)));
        return result;
    }

    private static List<String> context(JsonNode request) {
        JsonNode value = request.path("context");
        if (value.isMissingNode()) return List.of();
        if (!value.isArray() || value.size() > 4) {
            throw new GenerationException("INVALID_CONTEXT", "对话上下文格式无效。");
        }
        List<String> messages = new ArrayList<>();
        for (JsonNode message : value) {
            if (!message.isTextual() || message.textValue().length() > 500) {
                throw new GenerationException("INVALID_CONTEXT", "对话上下文格式无效。");
            }
            messages.add(message.textValue());
        }
        return messages;
    }

    private static String string(JsonNode request, String field, boolean optional) {
        JsonNode value = request.get(field);
        if (optional && (value == null || value.isNull())) {
            return null;
        }
        if (value == null || !value.isTextual()) {
            throw new GenerationException("INVALID_REQUEST", field + " 必须是字符串。");
        }
        return value.asText();
    }

    private static ObjectNode error(String code, String message) {
        ObjectNode response = JSON.createObjectNode().put("ok", false).put("code", code).put("message", message);
        response.set("issues", JSON.valueToTree(List.of()));
        return response;
    }
}
