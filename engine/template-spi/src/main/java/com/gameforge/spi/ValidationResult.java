package com.gameforge.spi;

import java.util.List;

public record ValidationResult(boolean valid, List<Issue> issues, List<String> solution) {
    public ValidationResult {
        issues = List.copyOf(issues);
        solution = List.copyOf(solution);
    }

    public static ValidationResult solved(List<String> solution) {
        return new ValidationResult(true, List.of(), solution);
    }

    public static ValidationResult rejected(String path, String message) {
        return new ValidationResult(false, List.of(new Issue(path, message)), List.of());
    }

    public record Issue(String path, String message) {}
}
