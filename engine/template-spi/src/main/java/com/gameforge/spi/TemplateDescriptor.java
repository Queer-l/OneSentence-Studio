package com.gameforge.spi;

import com.fasterxml.jackson.databind.JsonNode;

import java.util.List;

public record TemplateDescriptor(
        String id, String name, String description, int apiVersion, int schemaVersion,
        JsonNode schema, String examplePrompt, JsonNode exampleLevel, List<String> keywords) {
    public TemplateDescriptor {
        keywords = List.copyOf(keywords);
    }
}
