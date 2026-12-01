package com.gameforge.core;

import com.gameforge.spi.GameTemplate;

public record TemplateRules(String gameplay, String outcome, String settlement) {
    public static TemplateRules of(GameTemplate template) {
        if (template instanceof CustomTemplate custom) template = custom.base();
        return switch (template.descriptor().id()) {
            case BlankTemplate.ID -> null;
            case "escape" -> new TemplateRules("调查场景，利用线索或道具解开谜题。",
                    "完成最终谜题或达成逃脱目标即获胜。", "达成目标后展示通关结果。");
            case "grid-maze" -> new TemplateRules("在网格迷宫中移动并绕开障碍。",
                    "取得钥匙后抵达出口即获胜。", "抵达出口并满足条件后展示通关结果。");
            case "arcade-memory" -> new TemplateRules("每次翻开两张牌，匹配成功后保留配对。",
                    "限时内找齐所有配对获胜，时间耗尽且尚未找齐则失败。", "展示胜负和已完成的配对数。");
            case "arcade-breakout" -> new TemplateRules("移动挡板反弹球来击碎砖块，漏接消耗机会。",
                    "清除所有砖块获胜，机会用完且仍有砖块则失败。", "展示胜负和砖块清除进度。");
            case "arcade-runner" -> new TemplateRules("在前进过程中躲避障碍。",
                    "通过目标障碍或抵达终点获胜，撞上障碍并耗尽容错则失败。", "展示胜负和跑酷进度。");
            case "arcade-snake" -> new TemplateRules("控制蛇移动并收集目标物，收集后蛇身增长。",
                    "收集达到目标获胜，撞上墙壁或自己的身体则失败。", "展示胜负和收集数量。");
            case "arcade-catch" -> new TemplateRules("控制接取物体的位置，接住掉落的目标物。",
                    "限时内收集达到目标获胜，时间耗尽且未达标则失败。", "展示胜负和收集数量。");
            default -> {
                var guide = template.generationGuide();
                yield new TemplateRules(guide == null ? template.descriptor().description() : guide.gameplay(),
                        guide == null ? "根据玩法确定胜负。" : guide.winCondition(), "展示本局结果和达成进度。");
            }
        };
    }
}
