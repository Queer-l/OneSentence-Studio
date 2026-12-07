package com.gameforge.core;

import com.fasterxml.jackson.databind.JsonNode;
import com.gameforge.spi.TemplateDescriptor;
import com.gameforge.spi.ValidationResult.Issue;

import java.time.Duration;
import java.util.List;
import java.util.function.Consumer;

interface GenerationModel {
    record Repair(JsonNode candidate, List<Issue> issues) {}

    record Optimized(String prompt, boolean needsHtml, String reply) {}

    default Optimized optimizePrompt(String prompt, TemplateRules rules, String defaults,
                                     List<String> context, JsonNode previousLevel, boolean conversation) {
        return new Optimized(prompt, true, "");
    }

    JsonNode generate(String prompt, TemplateDescriptor template, TemplateRules rules, String defaults, String referenceHtml,
                      List<String> context, JsonNode previousLevel, Repair repair, Duration timeout);

    static GenerationModel from(EngineConfig config, Consumer<GameForge.GenerationStage> progress, Consumer<String> output) {
        return config.modelMode().equals("mock") ? new Mock() : new OnlineModel(config, progress, output);
    }

    final class Mock implements GenerationModel {
        @Override
        public JsonNode generate(String prompt, TemplateDescriptor template, TemplateRules rules, String defaults,
                                 String referenceHtml, List<String> context, JsonNode previousLevel, Repair repair, Duration timeout) {
            return template.exampleLevel().deepCopy();
        }
    }
}
