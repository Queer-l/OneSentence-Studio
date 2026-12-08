package com.gameforge.spi;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;

import java.io.IOException;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.util.Base64;

/**
 * 插件资源读取工具。
 *
 * <p>资源路径相对 {@code owner} 所在的包，例如 grid-maze 的 schema.json
 * 位于 {@code com/gameforge/maze/} 下。
 *
 * <p>game.html 支持两个占位符：{@code __LEVEL_BASE64__} 替换为关卡 JSON 的
 * Base64；{@code __GAME_STYLE__} 可选，替换为 SPI 自带的 game.css。
 */
public final class TemplateResources {
    private static final ObjectMapper JSON = new ObjectMapper();

    private TemplateResources() {}

    /** 读取 owner 同包的 JSON 资源。 */
    public static JsonNode json(Class<?> owner, String name) {
        try (InputStream stream = resource(owner, name)) {
            return JSON.readTree(stream);
        } catch (IOException exception) {
            throw new IllegalStateException("无法读取模板 JSON", exception);
        }
    }

    /** 读取 owner 同包的 game.html，并把关卡数据注入占位符。 */
    public static String html(Class<?> owner, JsonNode level) {
        try (InputStream stream = resource(owner, "game.html")) {
            String encoded = Base64.getEncoder().encodeToString(JSON.writeValueAsBytes(level));
            return bindHtml(new String(stream.readAllBytes(), StandardCharsets.UTF_8), encoded);
        } catch (IOException exception) {
            throw new IllegalStateException("无法渲染模板文件", exception);
        }
    }

    /** 替换 HTML 中的样式与关卡占位符；没有 __GAME_STYLE__ 时只替换关卡。 */
    public static String bindHtml(String html, String encodedLevel) {
        if (!html.contains("__GAME_STYLE__")) {
            return html.replace("__LEVEL_BASE64__", encodedLevel);
        }
        try (InputStream style = resource(TemplateResources.class, "game.css")) {
            return html.replace("__GAME_STYLE__", new String(style.readAllBytes(), StandardCharsets.UTF_8))
                    .replace("__LEVEL_BASE64__", encodedLevel);
        } catch (IOException exception) {
            throw new IllegalStateException("无法渲染模板文件", exception);
        }
    }

    /** 按 owner 的包路径查找资源；缺失时抛出 IOException。 */
    private static InputStream resource(Class<?> owner, String name) throws IOException {
        InputStream stream = owner.getResourceAsStream(name);
        if (stream == null) {
            throw new IOException("找不到模板资源 " + name);
        }
        return stream;
    }
}
