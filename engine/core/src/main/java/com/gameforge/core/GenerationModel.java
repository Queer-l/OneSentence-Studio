package com.gameforge.core;

import com.fasterxml.jackson.databind.JsonNode;
import com.gameforge.spi.TemplateDescriptor;
import com.gameforge.spi.ValidationResult.Issue;

import java.util.List;

interface GenerationModel {
    JsonNode generate(String prompt, TemplateDescriptor template, String defaults, List<String> context,
                      JsonNode previousLevel, List<Issue> issues);

    static GenerationModel from(EngineConfig config) {
        return config.modelMode().equals("mock") ? new Mock() : new OnlineModel(config);
    }

    final class Mock implements GenerationModel {
        @Override
        public JsonNode generate(String prompt, TemplateDescriptor template, String defaults, List<String> context,
                                 JsonNode previousLevel, List<Issue> issues) {
            return template.exampleLevel().deepCopy();
        }
    }
}
