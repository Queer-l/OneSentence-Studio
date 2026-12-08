package com.gameforge.spi;

import com.fasterxml.jackson.databind.JsonNode;

/**
 * 玩法模板的公开扩展契约。
 *
 * <p>独立插件以 JAR 形式提供实现，并在
 * {@code META-INF/services/com.gameforge.spi.GameTemplate} 中登记实现类全名。
 * 引擎按 {@code config.json} 的 {@code enabledPlugins} 加载 JAR，并通过
 * {@link java.util.ServiceLoader} 发现实现。
 *
 * <p>实现约束：public 且可无参实例化；每个 JAR 恰好一个实现；
 * {@code descriptor().apiVersion()} 必须为 1；模板 ID 必须唯一并匹配
 * {@code [a-z][a-z0-9-]{0,39}}。
 */
public interface GameTemplate {
    /** 返回模板元数据、关卡 JSON Schema、示例需求与示例关卡。 */
    TemplateDescriptor descriptor();

    /**
     * 校验模型返回的关卡 JSON。
     * 校验失败时通过 issues 说明具体字段；成功时可附带通关步骤。
     */
    ValidationResult validate(JsonNode level);

    /**
     * 将已校验的关卡渲染为可离线运行的单文件 HTML。
     * 返回内容会写入 game.html；空输出或超过 2 MB 视为失败。
     */
    String render(JsonNode level);

    /**
     * 可选的在线生成提示；返回 null 时引擎使用模板名称和简介兜底。
     */
    default GenerationGuide generationGuide() {
        return null;
    }

    /**
     * 补充给在线模型的玩法信息，四个字段均可为空。
     *
     * @param gameplay 基础玩法
     * @param winCondition 胜负与结算条件
     * @param validation 关卡校验方式
     * @param promptHint 提示词建议
     */
    record GenerationGuide(String gameplay, String winCondition, String validation, String promptHint) {}
}
