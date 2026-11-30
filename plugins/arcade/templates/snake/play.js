const game = {
  name: '贪吃蛇',
  instructions: '用方向键或下方按钮转向，避开墙壁和自己的身体。',
  play(round) {
    const columns = 20;
    const rows = 11;
    const tile = 30;
    const left = (width - columns * tile) / 2;
    const top = (height - rows * tile) / 2;
    const snake = [[6, 5], [5, 5], [4, 5]];
    let direction = [1, 0];
    let next = direction;
    let food;
    let eaten = 0;
    let elapsedSinceMove = 0;

    function foodPosition() {
      const empty = [];
      for (let row = 0; row < rows; row += 1) {
        for (let column = 0; column < columns; column += 1) {
          if (!snake.some(([x, y]) => x === column && y === row)) empty.push([column, row]);
        }
      }
      return empty[Math.floor(Math.random() * empty.length)];
    }
    food = foodPosition();
    const turn = (horizontal, vertical) => () => {
      if (horizontal !== -direction[0] || vertical !== -direction[1]) next = [horizontal, vertical];
    };
    const actions = { ArrowUp: turn(0, -1), ArrowDown: turn(0, 1), ArrowLeft: turn(-1, 0), ArrowRight: turn(1, 0) };
    round.keymap(actions);
    for (const [key, label] of [['ArrowUp', '↑'], ['ArrowDown', '↓'], ['ArrowLeft', '←'], ['ArrowRight', '→']]) {
      round.button(label, actions[key]);
    }

    function draw() {
      rect(0, 0, width, height, '#14332e');
      for (let row = 0; row < rows; row += 1) {
        for (let column = 0; column < columns; column += 1) {
          rect(left + column * tile, top + row * tile, tile - 1, tile - 1,
            (row + column) % 2 ? '#234c3d' : '#285341');
        }
      }
      circle(left + (food[0] + .5) * tile, top + (food[1] + .5) * tile, 9, '#f6b48c');
      snake.forEach(([x, y], index) => rect(left + x * tile + 2, top + y * tile + 2, tile - 4, tile - 4,
        index === 0 ? '#d1ffa3' : '#82c684'));
      round.stats(`果实 ${eaten} / ${level.goal}`);
    }
    draw();
    const interval = .245 - level.speed * .026;
    round.animate((elapsed) => {
      elapsedSinceMove += elapsed;
      if (elapsedSinceMove < interval) return;
      elapsedSinceMove -= interval;
      direction = next;
      const headX = snake[0][0] + direction[0];
      const headY = snake[0][1] + direction[1];
      const grow = headX === food[0] && headY === food[1];
      if (headX < 0 || headX >= columns || headY < 0 || headY >= rows ||
          snake.some(([x, y], index) => (grow || index !== snake.length - 1) && x === headX && y === headY)) {
        round.finish('撞到了墙壁或身体。');
        return;
      }
      snake.unshift([headX, headY]);
      if (grow) {
        eaten += 1;
        food = foodPosition();
      } else snake.pop();
      draw();
      if (eaten >= level.goal) round.finish('果实收集完成！', true);
    });
  }
};
