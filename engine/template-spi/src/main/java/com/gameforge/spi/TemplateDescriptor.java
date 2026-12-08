package com.gameforge.spi;

import com.fasterxml.jackson.databind.JsonNode;

import java.util.List;

/**
 * 插件模板的元数据。
 *
 * @param id 模板 ID；必须匹配 {@code [a-z][a-z0-9-]{0,39}} 且在注册表中唯一
 * @param name 界面显示名
 * @param description 模板简介
 * @param apiVersion 插件 SPI 版本；当前必须为 1
 * @param schemaVersion 关卡数据版本；必须大于等于 1
 * @param schema 关卡 JSON Schema，用于校验模型输出
 * @param examplePrompt 示例需求，也可作为离线示例的说明
 * @param exampleLevel 示例关卡，离线模式直接用它渲染
 * @param keywords 模板搜索关键词
 */
public record TemplateDescriptor(
        String id, String name, String description, int apiVersion, int schemaVersion,
        JsonNode schema, String examplePrompt, JsonNode exampleLevel, List<String> keywords) {
    /** 复制关键词列表，避免调用方修改后影响注册表。 */
    public TemplateDescriptor {
        keywords = List.copyOf(keywords);
    }
}
