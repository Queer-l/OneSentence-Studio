package com.gameforge.core;

import com.fasterxml.jackson.databind.JsonNode;
import com.gameforge.spi.GameTemplate;
import com.gameforge.spi.TemplateDescriptor;
import com.gameforge.spi.TemplateResources;
import com.gameforge.spi.ValidationResult;
import com.gameforge.spi.ValidationResult.Issue;

import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Locale;
import java.util.regex.Pattern;

final class BlankTemplate implements GameTemplate {
    static final String ID = "blank";
    private static final Pattern DOCUMENT = Pattern.compile(
            "\\A\\s*<!doctype\\s+html\\s*>\\s*<html(?:\\s[^>]*)?>[\\s\\S]*</html\\s*>\\s*\\z",
            Pattern.CASE_INSENSITIVE);
    private static final String TAG_ATTRIBUTES = "((?:\"[^\"]*\"|'[^']*'|[^'\">])*+)";
    private static final Pattern HTML_TOKEN = Pattern.compile(
            "<!--[\\s\\S]*?(?:-->|\\z)"
                    + "|<(script|style|textarea|title)(?=[\\s/>])" + TAG_ATTRIBUTES + ">[\\s\\S]*?(?:</\\1\\s*>|\\z)"
                    + "|<([a-z][\\w:-]*)(?=[\\s/>])" + TAG_ATTRIBUTES + ">",
            Pattern.CASE_INSENSITIVE);
    private static final Pattern ATTRIBUTE = Pattern.compile(
            "([^\\s\"'<>/=]+)(?:\\s*=\\s*(?:\"([^\"]*)\"|'([^']*)'|([^\\s\"'=<>]+)))?");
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
        String html = level.path("html").asText();
        if (!DOCUMENT.matcher(html).matches()) {
            return ValidationResult.rejected("/html", "请生成完整的 HTML 文档，包括 <!doctype html> 和 <html> 标签。");
        }
        var issues = offlineIssues(html);
        GameTuning.validate(level.path("tuning"), gameScripts(html)).ifPresent(issues::add);
        if (!issues.isEmpty()) return new ValidationResult(false, issues, List.of());
        return new ValidationResult(true, List.of(), List.of());
    }

    private static List<Issue> offlineIssues(String html) {
        var issues = new ArrayList<Issue>();
        var tokens = HTML_TOKEN.matcher(html);
        while (tokens.find()) {
            String tag = tokens.group(1) == null ? tokens.group(3) : tokens.group(1);
            if (!"script".equalsIgnoreCase(tag) && !"link".equalsIgnoreCase(tag)) continue;

            var attributes = attributes(tokens.group(1) == null ? tokens.group(4) : tokens.group(2));
            if (tag.equalsIgnoreCase("script") && attributes.containsKey("src")) {
                var issue = new Issue("/html", "发现 script src。请将游戏脚本内联到 HTML。");
                if (!issues.contains(issue)) issues.add(issue);
            }
            if (tag.equalsIgnoreCase("link") && attributes.containsKey("href")
                    && List.of(attributes.getOrDefault("rel", "").toLowerCase(Locale.ROOT).split("\\s+")).contains("stylesheet")) {
                var issue = new Issue("/html", "发现外部样式表。请将样式内联到 style 元素。");
                if (!issues.contains(issue)) issues.add(issue);
            }
        }
        return issues;
    }

    private static String gameScripts(String html) {
        var scripts = new StringBuilder();
        var tokens = HTML_TOKEN.matcher(html);
        while (tokens.find()) {
            if (tokens.group(1) == null || !"script".equalsIgnoreCase(tokens.group(1))) continue;
            var attributes = attributes(tokens.group(2));
            if (attributes.containsKey("src")) continue;
            String type = attributes.getOrDefault("type", "").strip().toLowerCase(Locale.ROOT);
            if (type.isEmpty() || List.of("module", "text/javascript", "application/javascript",
                    "text/ecmascript", "application/ecmascript").contains(type)) {
                scripts.append(html, tokens.end(2) + 1, tokens.end()).append('\n');
            }
        }
        return scripts.toString();
    }

    private static HashMap<String, String> attributes(String source) {
        var attributes = new HashMap<String, String>();
        var matcher = ATTRIBUTE.matcher(source);
        while (matcher.find()) {
            String value = matcher.group(2);
            if (value == null) value = matcher.group(3);
            if (value == null) value = matcher.group(4);
            attributes.putIfAbsent(matcher.group(1).toLowerCase(Locale.ROOT), value == null ? "" : value);
        }
        return attributes;
    }

    @Override
    public String render(JsonNode level) {
        String html = level.path("html").asText();
        JsonNode tuning = GameTuning.filtered(level.path("tuning"), gameScripts(html));
        return sandbox(level.path("title").asText(), html, GameTuning.bootstrap(tuning));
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
