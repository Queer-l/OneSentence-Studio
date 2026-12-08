package com.gameforge.arcade;

import com.fasterxml.jackson.databind.JsonNode;
import com.gameforge.spi.GameTemplate;
import com.gameforge.spi.TemplateDescriptor;
import com.gameforge.spi.TemplateResources;
import com.gameforge.spi.ValidationResult;

import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.text.Normalizer;
import java.util.Base64;
import java.util.HashSet;
import java.util.List;

/**
 * 随附小游戏插件。
 *
 * <p>同一份实现按 {@code -Darcade.game=<名字>} 打出不同 JAR；具体玩法和资源
 * 由 JAR 内的 {@code arcade/definition.json}、schema、example、shell.html
 * 与 play.js 决定。
 */
public final class ArcadeTemplate implements GameTemplate {
    /** 当前 JAR 的玩法定义，包含 ID、名称、Schema、示例与提示词建议。 */
    private final JsonNode definition = TemplateResources.json(ArcadeTemplate.class, "/arcade/definition.json");

    /** 元数据全部来自 definition.json；apiVersion 与 schemaVersion 均为 1。 */
    @Override
    public TemplateDescriptor descriptor() {
        return new TemplateDescriptor(field("id"), field("name"), field("description"), 1, 1,
                definition.get("schema"), field("examplePrompt"), definition.get("example"), List.of(field("name")));
    }

    @Override
    public GenerationGuide generationGuide() {
        return new GenerationGuide(field("gameplay"), field("winCondition"), field("validation"), field("promptHint"));
    }

    /** 校验标题、场景，以及翻牌玩法特有的卡面数量与去重约束。 */
    @Override
    public ValidationResult validate(JsonNode level) {
        if (level.path("title").asText().isBlank() || level.path("theme").asText().isBlank()) {
            return ValidationResult.rejected("$", "标题和场景不能为空白字符。");
        }
        if (definition.path("schema").path("properties").has("faces")) {
            var faces = level.path("faces");
            if (faces.size() != level.path("pairs").asInt()) {
                return ValidationResult.rejected("/faces", "卡面数量必须等于 pairs。");
            }
            var distinct = new HashSet<String>();
            for (var face : faces) {
                String display = Normalizer.normalize(face.asText().strip(), Normalizer.Form.NFC);
                if (display.isBlank() || !distinct.add(display)) {
                    return ValidationResult.rejected("/faces", "卡面必须非空且互不相同。");
                }
            }
        }
        return ValidationResult.solved(List.of());
    }

    /** 把关卡数据注入 shell.html，并内联 play.js。 */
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
