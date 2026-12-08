package com.gameforge.spi;

import java.util.List;

/**
 * 模板对关卡数据的校验结果。
 *
 * @param valid 是否通过
 * @param issues 未通过时的具体问题；path 使用 JSON Pointer 风格
 * @param solution 通过时的通关步骤，界面显示为「通关路线 N 步」
 */
public record ValidationResult(boolean valid, List<Issue> issues, List<String> solution) {
    /** 防御性复制，保证返回结果不可变。 */
    public ValidationResult {
        issues = List.copyOf(issues);
        solution = List.copyOf(solution);
    }

    /** 校验通过，并附带求解路线。 */
    public static ValidationResult solved(List<String> solution) {
        return new ValidationResult(true, List.of(), solution);
    }

    /** 校验失败，返回一条具体问题。 */
    public static ValidationResult rejected(String path, String message) {
        return new ValidationResult(false, List.of(new Issue(path, message)), List.of());
    }

    /** 单条校验问题；path 指向关卡中的字段。 */
    public record Issue(String path, String message) {}
}
