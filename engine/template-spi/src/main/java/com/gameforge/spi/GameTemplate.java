package com.gameforge.spi;

import com.fasterxml.jackson.databind.JsonNode;

public interface GameTemplate {
    TemplateDescriptor descriptor();
    ValidationResult validate(JsonNode level);
    String render(JsonNode level);

    default GenerationGuide generationGuide() {
        return null;
    }

    record GenerationGuide(String gameplay, String winCondition, String validation, String promptHint) {}
}
