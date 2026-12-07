package com.gameforge.core;

import com.fasterxml.jackson.databind.JsonNode;
import com.gameforge.spi.ValidationResult.Issue;

import java.math.BigDecimal;
import java.nio.charset.StandardCharsets;
import java.util.Base64;
import java.util.HashSet;
import java.util.Optional;
import java.util.regex.Pattern;

final class GameTuning {
    private static final String SETTINGS = "(?<![\\w$.])window" + settingsProperty("gameForgeSettings");
    private static final Pattern SETTINGS_ALIAS = Pattern.compile(
            "\\b(?:const|let|var)\\s+([A-Za-z_$][\\w$]*)\\s*=\\s*" + SETTINGS
                    + "(?=[ \\t]*(?:[;,\\r\\n}]|$))");

    private GameTuning() {}

    static Optional<Issue> validate(JsonNode tuning, String scripts) {
        var ids = new HashSet<String>();
        var aliases = SETTINGS_ALIAS.matcher(scripts).results().map(match -> match.group(1)).distinct().toList();
        for (JsonNode parameter : tuning) {
            String id = parameter.path("id").asText();
            if (!ids.add(id)) return issue("参数 ID 必须唯一：" + id);
            var min = parameter.get("min").decimalValue();
            var max = parameter.get("max").decimalValue();
            var step = parameter.get("step").decimalValue();
            var value = parameter.get("default").decimalValue();
            if (min.compareTo(max) >= 0 || value.compareTo(min) < 0 || value.compareTo(max) > 0
                    || step.signum() <= 0 || step.compareTo(max.subtract(min)) > 0
                    || !onStep(max, min, step) || !onStep(value, min, step)
                    || parameter.path("label").asText().isBlank()) {
                return issue("请修正参数的范围、步长、默认值或名称：" + id);
            }
            String property = settingsProperty(id);
            if (!Pattern.compile(SETTINGS + property).matcher(scripts).find()
                    && aliases.stream().noneMatch(alias -> Pattern.compile(
                    "(?<![\\w$.])" + Pattern.quote(alias) + property).matcher(scripts).find())) {
                return issue("游戏逻辑需读取 window.gameForgeSettings." + id);
            }
        }
        return Optional.empty();
    }

    private static String settingsProperty(String name) {
        String key = Pattern.quote(name);
        return "\\s*(?:(?:\\?\\.)?\\s*\\[\\s*(?:'" + key + "'|\"" + key
                + "\")\\s*\\]|(?:\\?\\.|\\.)\\s*" + key + "(?![\\w$]))";
    }

    private static boolean onStep(BigDecimal value, BigDecimal min, BigDecimal step) {
        return value.stripTrailingZeros().scale() <= 6 && min.stripTrailingZeros().scale() <= 6
                && step.stripTrailingZeros().scale() <= 6 && value.subtract(min).remainder(step).signum() == 0;
    }

    private static Optional<Issue> issue(String message) {
        return Optional.of(new Issue("/tuning", message));
    }

    static String bootstrap(JsonNode tuning) {
        if (tuning.isEmpty()) return "";
        String data = Base64.getEncoder().encodeToString(tuning.toString().getBytes(StandardCharsets.UTF_8));
        return """
                <script id="gameforge-tuning" type="application/octet-stream">%s</script>
                <script>(() => {
                  const data = document.getElementById('gameforge-tuning').textContent;
                  const tuning = JSON.parse(new TextDecoder().decode(Uint8Array.from(atob(data), char => char.charCodeAt(0))));
                  const values = Object.assign(Object.create(null), Object.fromEntries(tuning.map(parameter => [parameter.id, parameter.default])));
                  window.gameForgeSettings = values;
                  window.addEventListener('message', event => {
                    if (event.source !== parent || event.data?.type !== 'gameforge:settings') return;
                    for (const parameter of tuning) {
                      const value = event.data.values?.[parameter.id];
                      if (Number.isFinite(value) && value >= parameter.min && value <= parameter.max) values[parameter.id] = value;
                    }
                    window.dispatchEvent(new CustomEvent('gameforge:settings', { detail: { ...values } }));
                  });
                })();</script>
                """.formatted(data);
    }
}
