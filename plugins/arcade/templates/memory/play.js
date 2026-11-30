const game = {
  name: '记忆翻牌',
  memory: true,
  instructions: '依次点开两张牌，记住图案的位置并在倒计时结束前完成配对。',
  play(round) {
    const board = element('memory');
    const symbols = ['◆', '●', '▲', '■', '✦', '☾', '✿', '♠', '♥', '⚓', '☀', '♫'].slice(0, level.pairs);
    const deck = [...symbols, ...symbols];
    for (let last = deck.length - 1; last > 0; last -= 1) {
      const other = Math.floor(Math.random() * (last + 1));
      [deck[last], deck[other]] = [deck[other], deck[last]];
    }
    board.style.setProperty('--columns', level.pairs > 8 ? 6 : 4);
    const face = (card, shown) => {
      card.dataset.face = String(shown);
      card.textContent = shown ? card.dataset.symbol : '？';
      card.setAttribute('aria-label', shown ? card.dataset.symbol : '翻开第 ' + card.dataset.index + ' 张牌');
    };
    let first;
    let locked = false;
    let matched = 0;
    let remaining = level.seconds;
    let flipTimer;
    round.signal.addEventListener('abort', () => clearTimeout(flipTimer), { once: true });
    const cards = deck.map((symbol, index) => {
      const card = document.createElement('button');
      card.type = 'button';
      card.dataset.symbol = symbol;
      card.dataset.index = String(index + 1);
      face(card, false);
      card.addEventListener('click', () => {
        if (locked || card === first || card.disabled) return;
        face(card, true);
        if (!first) { first = card; return; }
        const other = first;
        first = undefined;
        if (other.dataset.symbol === symbol) {
          for (const pairCard of [card, other]) {
            pairCard.dataset.matched = 'true';
            pairCard.disabled = true;
          }
          matched += 1;
          if (matched === level.pairs) {
            round.stats(`已配对 ${matched} / ${level.pairs} · ${Math.ceil(remaining)} 秒`);
            round.finish('全部配对成功！', true);
          }
        } else {
          locked = true;
          flipTimer = setTimeout(() => {
            face(card, false);
            face(other, false);
            locked = false;
          }, 640);
        }
      }, { signal: round.signal });
      return card;
    });
    board.replaceChildren(...cards);
    cards[0].focus();
    round.animate((elapsed) => {
      remaining = Math.max(0, remaining - elapsed);
      round.stats(`已配对 ${matched} / ${level.pairs} · ${Math.ceil(remaining)} 秒`);
      if (!remaining) {
        for (const card of cards) card.disabled = true;
        round.finish('时间到。');
      }
    });
  }
};
