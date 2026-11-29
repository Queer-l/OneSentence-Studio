package com.gameforge.spi;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;

import java.io.IOException;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.util.Base64;

public final class TemplateResources {
    private static final ObjectMapper JSON = new ObjectMapper();

    private TemplateResources() {}

    public static JsonNode json(Class<?> owner, String name) {
        try (InputStream stream = resource(owner, name)) {
            return JSON.readTree(stream);
        } catch (IOException exception) {
            throw new IllegalStateException("无法读取模板 JSON", exception);
        }
    }

    public static String html(Class<?> owner, JsonNode level) {
        try (InputStream stream = resource(owner, "game.html")) {
            String encoded = Base64.getEncoder().encodeToString(JSON.writeValueAsBytes(level));
            return bindHtml(new String(stream.readAllBytes(), StandardCharsets.UTF_8), encoded);
        } catch (IOException exception) {
            throw new IllegalStateException("无法渲染模板文件", exception);
        }
    }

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

    private static InputStream resource(Class<?> owner, String name) throws IOException {
        InputStream stream = owner.getResourceAsStream(name);
        if (stream == null) {
            throw new IOException("找不到模板资源 " + name);
        }
        return stream;
    }
}
