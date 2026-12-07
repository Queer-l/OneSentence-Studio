package com.gameforge.core;

import com.gameforge.spi.ValidationResult.Issue;
import java.util.List;

public final class GenerationException extends RuntimeException {
    private final String code;
    private final List<Issue> issues;
    private final String modelReply;

    public GenerationException(String code, String message) {
        this(code, message, List.of());
    }

    public GenerationException(String code, String message, List<Issue> issues) {
        this(code, message, issues, null);
    }

    GenerationException(String code, String message, String modelReply) {
        this(code, message, List.of(), modelReply);
    }

    private GenerationException(String code, String message, List<Issue> issues, String modelReply) {
        super(message);
        this.code = code;
        this.issues = List.copyOf(issues);
        this.modelReply = modelReply;
    }

    public String code() { return code; }
    public List<Issue> issues() { return issues; }
    String modelReply() { return modelReply; }

    boolean repairableReply() {
        return code.equals("MODEL_INVALID_RESPONSE") || code.equals("MODEL_OUTPUT_TRUNCATED");
    }
}
