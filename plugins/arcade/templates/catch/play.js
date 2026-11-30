const game = {
  name: '接金币',
  instructions: '用 ←、→ 或在场地滑动移动篮子，在时间结束前接住金币。',
  play(round) {
    const basketY = 315;
    const basketWidth = 88;
    const radius = 10;
    const coins = [];
    const move = round.paddle();
    let basket = width / 2;
    let caught = 0;
    let remaining = level.seconds;
    let untilSpawn = 0;
    let lastPosition = basket;

    round.animate((elapsed) => {
      remaining = Math.max(0, remaining - elapsed);
      untilSpawn -= elapsed;
      basket = clamp(move(basket, 465, elapsed), basketWidth / 2, width - basketWidth / 2);
      if (untilSpawn <= 0) {
        lastPosition = clamp(lastPosition + (Math.random() - .5) * 440, 35, width - 35);
        coins.push({ x: lastPosition, y: -radius });
        untilSpawn += .83;
      }
      rect(0, 0, width, height, '#232449');
      for (let index = 0; index < 8; index += 1) {
        circle(38 + index * 79, 34 + (index * 35) % 122, 2, '#d8ccff');
      }
      for (let index = coins.length - 1; index >= 0; index -= 1) {
        const coin = coins[index];
        const previous = coin.y;
        coin.y += 199 * elapsed;
        if (previous + radius < basketY && coin.y + radius >= basketY && Math.abs(coin.x - basket) <= basketWidth / 2) {
          coins.splice(index, 1);
          caught += 1;
        } else if (coin.y - radius > height) coins.splice(index, 1);
        else {
          circle(coin.x, coin.y, radius, '#ffcd68');
          rect(coin.x - 1, coin.y - 5, 3, 10, '#a46c29');
        }
      }
      rect(basket - basketWidth / 2, basketY, basketWidth, 7, '#ffa2ad');
      rect(basket - basketWidth / 2 + 6, basketY + 7, basketWidth - 12, 17, '#b76181');
      round.stats(`金币 ${caught} / ${level.goal} · ${Math.ceil(remaining)} 秒`);
      if (caught >= level.goal) round.finish('金币已收集完成！', true);
      else if (!remaining) round.finish('时间到。');
    });
  }
};
