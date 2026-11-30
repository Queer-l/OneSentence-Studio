const game = {
  name: '弹球打砖块',
  instructions: '用 ←、→ 或在场地滑动移动挡板，打掉所有砖块。',
  play(round) {
    const paddleWidth = 104;
    const paddleY = 326;
    const radius = 7;
    const speed = 180 + level.speed * 26;
    const colors = ['#ffd084', '#f294b2', '#b8a2f3', '#89c8fb', '#96e4be', '#dce69c'];
    const bricks = Array.from({ length: level.rows * 9 }, (_, index) => ({
      x: 24 + index % 9 * 66, y: 27 + Math.floor(index / 9) * 26,
      color: colors[Math.floor(index / 9)], active: true
    }));
    const move = round.paddle();
    let paddle = width / 2;
    let lives = 3;
    let remaining = bricks.length;
    const ball = {};
    function resetBall() {
      Object.assign(ball, { x: paddle, y: paddleY - radius - 2, vx: speed * .55, vy: -speed * .84 });
    }
    resetBall();

    round.animate((elapsed) => {
      paddle = clamp(move(paddle, 500, elapsed), paddleWidth / 2, width - paddleWidth / 2);
      const previousY = ball.y;
      ball.x += ball.vx * elapsed;
      ball.y += ball.vy * elapsed;
      if (ball.x < radius || ball.x > width - radius) {
        ball.x = clamp(ball.x, radius, width - radius);
        ball.vx *= -1;
      }
      if (ball.y < radius) {
        ball.y = radius;
        ball.vy = Math.abs(ball.vy);
      }
      if (ball.vy > 0 && previousY + radius <= paddleY && ball.y + radius >= paddleY &&
          Math.abs(ball.x - paddle) <= paddleWidth / 2 + radius) {
        const angle = clamp((ball.x - paddle) / (paddleWidth / 2), -.92, .92);
        ball.y = paddleY - radius;
        ball.vx = speed * (Math.abs(angle) < .12 ? (Math.sign(ball.vx) || 1) * .12 : angle);
        ball.vy = -Math.sqrt(speed * speed - ball.vx * ball.vx);
      }
      const hit = bricks.find((brick) => brick.active && ball.x + radius > brick.x && ball.x - radius < brick.x + 60 &&
        ball.y + radius > brick.y && ball.y - radius < brick.y + 19);
      if (hit) {
        hit.active = false;
        remaining -= 1;
        if (previousY + radius <= hit.y || previousY - radius >= hit.y + 19) ball.vy *= -1;
        else ball.vx *= -1;
      }
      if (ball.y - radius > height) {
        lives -= 1;
        if (lives) resetBall();
      }
      rect(0, 0, width, height, '#192337');
      for (const brick of bricks) if (brick.active) rect(brick.x, brick.y, 60, 19, brick.color);
      rect(paddle - paddleWidth / 2, paddleY, paddleWidth, 12, '#90e4ee');
      circle(ball.x, ball.y, radius, '#fff5d3');
      round.stats(`剩余砖块 ${remaining} · 生命 ${lives}`);
      if (!remaining) round.finish('砖块已全部清除！', true);
      else if (!lives) round.finish('小球用完了。');
    });
  }
};
