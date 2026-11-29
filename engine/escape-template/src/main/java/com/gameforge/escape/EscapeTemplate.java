package com.gameforge.escape;

import com.fasterxml.jackson.databind.JsonNode;
import com.gameforge.spi.GameTemplate;
import com.gameforge.spi.TemplateDescriptor;
import com.gameforge.spi.TemplateResources;
import com.gameforge.spi.ValidationResult;

import java.util.ArrayDeque;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.List;
import java.util.Set;

public final class EscapeTemplate implements GameTemplate {
    private final TemplateDescriptor descriptor = new TemplateDescriptor(
            "escape", "点击解谜", "点击场景物件收集道具并完成目标。关卡从空旗标集合开始，操作只增加旗标。", 1, 1,
            TemplateResources.json(EscapeTemplate.class, "schema.json"),
            "做一个密室逃脱，翻开地毯找到钥匙，再用钥匙开门。",
            TemplateResources.json(EscapeTemplate.class, "example.json"),
            List.of("解谜", "密室", "翻开", "逃脱", "地毯", "escape", "puzzle"));

    @Override
    public TemplateDescriptor descriptor() {
        return descriptor;
    }

    @Override
    public GenerationGuide generationGuide() {
        return new GenerationGuide(
                "点击场景中的物件，发现线索或收集道具，再按条件解锁操作。",
                "完成关卡目标，例如找到钥匙并打开房门。",
                "检查道具与操作条件的引用，并搜索一条从初始状态到通关的操作顺序。",
                "填写主题、场景、关键道具和线索。\n例如：废弃天文台，旋转望远镜看到密码，用密码打开控制室。");
    }

    @Override
    public ValidationResult validate(JsonNode level) {
        Set<String> flags = new HashSet<>();
        for (JsonNode flag : level.get("flags")) {
            if (!flags.add(flag.get("id").asText())) {
                return ValidationResult.rejected("/flags", "旗标 ID 必须唯一。");
            }
        }
        String winFlag = level.get("winFlag").asText();
        if (!flags.contains(winFlag)) {
            return ValidationResult.rejected("/winFlag", "胜利旗标未定义。");
        }

        List<Action> actions = new ArrayList<>();
        Set<String> actionIds = new HashSet<>();
        for (JsonNode node : level.get("actions")) {
            Set<String> requires = strings(node.get("requires"));
            Set<String> grants = strings(node.get("grants"));
            if (!actionIds.add(node.get("id").asText())) {
                return ValidationResult.rejected("/actions", "操作 ID 必须唯一。");
            }
            if (!flags.containsAll(requires) || !flags.containsAll(grants)) {
                return ValidationResult.rejected("/actions", "操作引用了未定义的旗标。");
            }
            actions.add(new Action(node.get("label").asText(), requires, grants));
        }

        ArrayDeque<State> pending = new ArrayDeque<>();
        Set<Set<String>> visited = new HashSet<>();
        pending.add(new State(Set.of(), List.of()));
        visited.add(Set.of());
        while (!pending.isEmpty()) {
            State state = pending.remove();
            if (state.flags().contains(winFlag)) {
                return ValidationResult.solved(state.steps());
            }
            for (Action action : actions) {
                if (!state.flags().containsAll(action.requires())) {
                    continue;
                }
                Set<String> nextFlags = new HashSet<>(state.flags());
                nextFlags.addAll(action.grants());
                if (visited.add(nextFlags)) {
                    List<String> steps = new ArrayList<>(state.steps());
                    steps.add(action.label());
                    pending.add(new State(nextFlags, steps));
                }
            }
        }
        return ValidationResult.rejected("/actions", "从初始状态无法获得胜利旗标，请检查道具和操作顺序。");
    }

    @Override
    public String render(JsonNode level) {
        return TemplateResources.html(EscapeTemplate.class, level);
    }

    private static Set<String> strings(JsonNode nodes) {
        Set<String> result = new HashSet<>();
        nodes.forEach(node -> result.add(node.asText()));
        return result;
    }

    private record Action(String label, Set<String> requires, Set<String> grants) {}
    private record State(Set<String> flags, List<String> steps) {}
}
