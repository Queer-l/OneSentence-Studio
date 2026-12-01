package com.gameforge.core;

import com.fasterxml.jackson.databind.JsonNode;
import com.gameforge.spi.GameTemplate.GenerationGuide;
import com.gameforge.spi.TemplateDescriptor;
import com.gameforge.spi.ValidationResult.Issue;

import java.time.Duration;
import java.util.List;

interface GenerationModel {
    record Repair(JsonNode candidate, List<Issue> issues) {}

    default String optimizePrompt(String prompt, TemplateDescriptor template, GenerationGuide guide, String defaults,
                                  List<String> context, boolean revision) {
        return prompt;
    }

    JsonNode generate(String prompt, TemplateDescriptor template, GenerationGuide guide, String defaults,
                      List<String> context, JsonNode previousLevel, Repair repair, boolean tunable, Duration timeout);

    static GenerationModel from(EngineConfig config) {
        return config.modelMode().equals("mock") ? new Mock() : new OnlineModel(config);
    }

    final class Mock implements GenerationModel {
        @Override
        public JsonNode generate(String prompt, TemplateDescriptor template, GenerationGuide guide, String defaults,
                                 List<String> context, JsonNode previousLevel, Repair repair, boolean tunable, Duration timeout) {
            return template.exampleLevel().deepCopy();
        }
    }
}
