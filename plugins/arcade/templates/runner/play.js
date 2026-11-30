const game = {
  name: '节奏跑酷',
  instructions: '按空格、↑ 或点击场地跳跃，跨过所有障碍。',
  play(round) {
    const ground = 290;
    const runnerX = 95;
    const runnerSize = 32;
    const speed = 172 + level.speed * 19;
    const obstacles = Array.from({ length: level.goal }, (_, index) => ({
      x: 475 + index * 265 + (index % 3) * 14, height: 27 + (index % 4) * 5
    }));
    let lift = 0;
    let velocity = 0;
    let passed = 0;
    let travelled = 0;
    const jump = () => { if (lift === 0 && velocity === 0) velocity = 400; };
    round.keymap({ ' ': jump, ArrowUp: jump });
    round.button('跳跃', jump);
    canvas.addEventListener('pointerdown', jump, { signal: round.signal });

    round.animate((elapsed) => {
      velocity -= 1080 * elapsed;
      lift = Math.max(0, lift + velocity * elapsed);
      if (!lift) velocity = 0;
      travelled += speed * elapsed;
      rect(0, 0, width, height, '#192044');
      circle(515, 85, 38, '#e6aaf8');
      for (let index = 0; index < 9; index += 1) {
        const left = ((index * 96 - travelled * .23) % 864 + 864) % 864 - 120;
        const tall = 64 + (index * 35) % 113;
        rect(left, ground - tall, 75, tall, '#30376d');
      }
      rect(0, ground, width, height - ground, '#282044');
      rect(0, ground, width, 3, '#b9a4ff');
      for (const obstacle of obstacles) {
        const left = obstacle.x - travelled;
        if (left + 28 < runnerX) continue;
        if (left > width) break;
        rect(left, ground - obstacle.height, 28, obstacle.height, '#ff9571');
      }
      rect(runnerX, ground - runnerSize - lift, runnerSize, runnerSize, '#8fe8ff');
      rect(runnerX + 20, ground - 24 - lift, 5, 5, '#192044');
      while (passed < obstacles.length && obstacles[passed].x - travelled + 28 <= runnerX) passed += 1;
      round.stats(`已通过 ${passed} / ${level.goal} 个障碍`);
      const next = obstacles[passed];
      if (!next) round.finish('到达终点！', true);
      else if (next.x - travelled < runnerX + runnerSize && lift < next.height) round.finish('撞到了障碍。');
    });
  }
};
