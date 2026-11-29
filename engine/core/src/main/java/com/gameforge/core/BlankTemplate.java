package com.gameforge.core;

import com.fasterxml.jackson.databind.JsonNode;
import com.gameforge.spi.GameTemplate;
import com.gameforge.spi.TemplateDescriptor;
import com.gameforge.spi.TemplateResources;
import com.gameforge.spi.ValidationResult;

import java.util.List;
import java.util.regex.Pattern;

final class BlankTemplate implements GameTemplate {
    static final String ID = "blank";
    private static final Pattern DOCUMENT = Pattern.compile(
            "\\A\\s*<!doctype\\s+html\\s*>\\s*<html(?:\\s[^>]*)?>[\\s\\S]*</html\\s*>\\s*\\z",
            Pattern.CASE_INSENSITIVE);
    private final TemplateDescriptor descriptor = new TemplateDescriptor(
            ID, "空模板", "按描述自由生成 HTML 小游戏。", 1, 1,
            TemplateResources.json(BlankTemplate.class, "blank-schema.json"),
            "做一个点击星星得分的小游戏，点到 5 颗星星就获胜。",
            TemplateResources.json(BlankTemplate.class, "blank-example.json"), List.of());

    @Override
    public TemplateDescriptor descriptor() {
        return descriptor;
    }

    @Override
    public ValidationResult validate(JsonNode level) {
        if (!DOCUMENT.matcher(level.path("html").asText()).matches()) {
            return ValidationResult.rejected("/html", "请生成完整的 HTML 文档，包括 <!doctype html> 和 <html> 标签。");
        }
        return new ValidationResult(true, List.of(), List.of());
    }

    @Override
    public String render(JsonNode level) {
        return sandbox(level.path("title").asText(), level.path("html").asText(), "");
    }

    static String sandbox(String title, String html, String headContent) {
        String safeTitle = escape(title);
        String policy = """
                <meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; media-src data: blob:; font-src data:; form-action 'none'; base-uri 'none'">
                """;
        String content = html.strip().replaceFirst("(?i)\\A<!doctype\\s+html\\s*>", "");
        String document = "<!doctype html>\n<meta charset=\"utf-8\">\n" + policy + headContent + content;
        return """
                <!doctype html>
                <html lang="zh-CN">
                <head>
                  <meta charset="utf-8">
                  <meta name="viewport" content="width=device-width, initial-scale=1">
                  <title>%s</title>
                  <style>html,body,iframe{width:100%%;height:100%%;margin:0;border:0;display:block}</style>
                </head>
                <body><iframe title="%s" sandbox="allow-scripts" srcdoc="%s"></iframe></body>
                </html>
                """.formatted(safeTitle, safeTitle, escape(document));
    }

    private static String escape(String value) {
        return value.replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;").replace("\"", "&quot;");
    }
}
