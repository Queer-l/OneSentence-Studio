package com.gameforge.maze;

import com.fasterxml.jackson.databind.JsonNode;
import com.gameforge.spi.GameTemplate;
import com.gameforge.spi.TemplateDescriptor;
import com.gameforge.spi.TemplateResources;
import com.gameforge.spi.ValidationResult;

import java.util.ArrayDeque;
import java.util.ArrayList;
import java.util.Collections;
import java.util.HashMap;
import java.util.List;
import java.util.Map;

/**
 * 独立迷宫模板，也是最小插件 JAR 的示例。
 *
 * <p>JAR 内包含本实现、{@code META-INF/services} 注册文件，以及
 * schema.json、example.json、game.html 资源。关卡 grid 中：
 * {@code #} 墙、{@code .} 通路、{@code S} 起点、{@code K} 钥匙、{@code E} 出口。
 *
 * <p>接入方式：把 JAR 放入插件目录，并在 config.json 的 enabledPlugins 中启用。
 */
public final class GridMazeTemplate implements GameTemplate {
    /** 上、右、下、左；顺序决定 BFS 在等长路线中的方向偏好。 */
    private static final List<Move> MOVES = List.of(
            new Move(0, -1, "上"), new Move(1, 0, "右"), new Move(0, 1, "下"), new Move(-1, 0, "左"));

    /** apiVersion 与 schemaVersion 均为 1。 */
    private final TemplateDescriptor descriptor = new TemplateDescriptor(
            "grid-maze", "网格迷宫", "用方向键移动，避开墙壁，拾取钥匙后抵达出口。", 1, 1,
            TemplateResources.json(GridMazeTemplate.class, "schema.json"),
            "做一个 8×8 的迷宫，用方向键移动，先拿钥匙再走到出口。",
            TemplateResources.json(GridMazeTemplate.class, "example.json"),
            List.of("迷宫", "走格", "方向键", "maze"));

    @Override
    public TemplateDescriptor descriptor() {
        return descriptor;
    }

    /** 供在线模型参考的基础玩法、胜负条件、校验方式和提示词建议。 */
    @Override
    public GenerationGuide generationGuide() {
        return new GenerationGuide(
                "用方向键在网格中移动，绕开墙壁并寻找钥匙。",
                "拿到钥匙后抵达出口。",
                "检查地图形状、起点、钥匙和出口，再搜索一条取钥匙后到达出口的路线。",
                "填写主题、地图尺寸、难度和路径偏好。\n例如：8×8 的地下遗迹，难度中等，钥匙放在一条支路尽头。");
    }

    /**
     * 校验关卡，并求出一条「先取钥匙再抵达出口」的路线。
     * BFS 的状态包含当前位置和是否已持有钥匙，墙不可通过。
     */
    @Override
    public ValidationResult validate(JsonNode level) {
        List<String> grid = new ArrayList<>();
        level.get("grid").forEach(row -> grid.add(row.asText()));
        int width = grid.getFirst().length();
        Map<Character, State> markers = new HashMap<>();
        // 所有行必须等宽，才能按坐标上下左右寻路。
        for (int rowIndex = 0; rowIndex < grid.size(); rowIndex++) {
            String row = grid.get(rowIndex);
            if (row.length() != width) {
                return ValidationResult.rejected("/grid/" + rowIndex, "每一行必须具有相同的宽度。");
            }
            for (int column = 0; column < width; column++) {
                char symbol = row.charAt(column);
                // S、K、E 各只能出现一次。
                if ("SKE".indexOf(symbol) >= 0 && markers.putIfAbsent(symbol, new State(column, rowIndex, false)) != null) {
                    return ValidationResult.rejected("/grid", "S、K、E 必须各出现一次。");
                }
            }
        }
        if (markers.size() != 3) {
            return ValidationResult.rejected("/grid", "地图必须包含一个起点 S、一把钥匙 K 和一个出口 E。");
        }

        State start = markers.get('S');
        ArrayDeque<State> pending = new ArrayDeque<>();
        Map<State, Step> previous = new HashMap<>();
        pending.add(start);
        previous.put(start, null);
        // 同一格「持钥匙」与「未持钥匙」是不同状态，避免取钥匙后被当作已访问。
        while (!pending.isEmpty()) {
            State current = pending.remove();
            // 只有已持钥匙且到达出口才算通关。
            if (current.key() && grid.get(current.row()).charAt(current.column()) == 'E') {
                return ValidationResult.solved(solution(previous, current));
            }
            for (Move move : MOVES) {
                int nextColumn = current.column() + move.columns();
                int nextRow = current.row() + move.rows();
                if (nextColumn < 0 || nextColumn >= width || nextRow < 0 || nextRow >= grid.size()) {
                    continue;
                }
                char symbol = grid.get(nextRow).charAt(nextColumn);
                if (symbol == '#') {
                    continue;
                }
                State next = new State(nextColumn, nextRow, current.key() || symbol == 'K');
                if (!previous.containsKey(next)) {
                    previous.put(next, new Step(current, move.label()));
                    pending.add(next);
                }
            }
        }
        return ValidationResult.rejected("/grid", "从起点出发无法取钥匙并抵达出口。请检查地图连通性。");
    }

    /** 把关卡 JSON 注入 game.html 的 __LEVEL_BASE64__ 占位符。 */
    @Override
    public String render(JsonNode level) {
        return TemplateResources.html(GridMazeTemplate.class, level);
    }

    /** 从终点回溯父节点，反转后得到从起点出发的方向序列。 */
    private static List<String> solution(Map<State, Step> previous, State current) {
        List<String> directions = new ArrayList<>();
        for (Step step = previous.get(current); step != null; step = previous.get(step.parent())) {
            directions.add(step.label());
        }
        Collections.reverse(directions);
        return directions;
    }

    /** 搜索状态：位置 + 是否已持钥匙。 */
    private record State(int column, int row, boolean key) {}
    /** 回溯记录：父状态和走向父状态的方向。 */
    private record Step(State parent, String label) {}
    /** 一次移动：列偏移、行偏移和方向文字。 */
    private record Move(int columns, int rows, String label) {}
}
