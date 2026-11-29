package com.gameforge.core;

import com.gameforge.spi.ValidationResult.Issue;
import java.util.List;

public final class GenerationException extends RuntimeException {
    private final String code;
    private final List<Issue> issues;

    public GenerationException(String code, String message) {
        this(code, message, List.of());
    }

    public GenerationException(String code, String message, List<Issue> issues) {
        super(message);
        this.code = code;
        this.issues = List.copyOf(issues);
    }

    public String code() { return code; }
    public List<Issue> issues() { return issues; }
}
