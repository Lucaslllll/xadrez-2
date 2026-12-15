# ♟ Xadrez LAN

Jogo de xadrez completo para jogar no navegador contra um amigo na mesma rede Wi-Fi/LAN.
Visual moderno estilo chess.com, com peças SVG, animações e sons. **Sem dependências
externas** — só precisa do **Node.js**.

## Como jogar

1. Nesta pasta, rode:

   ```bash
   node server.js
   ```

2. O terminal mostra dois links, por exemplo:

   ```
   Neste computador:   http://localhost:3000
   Para o seu amigo:   http://10.0.0.248:3000   <-- envie este link
   ```

3. **Você** abre o link `localhost`. Digite seu nome (opcional) e clique em **Entrar no jogo**.
4. **Envie o segundo link** (o do IP) para o seu amigo no mesmo Wi-Fi. Ele entra e já começa.

As **cores são sorteadas** a cada partida — você não fica eternamente com as brancas.
Quem entrar depois dos dois primeiros assiste (e pode usar o chat).

## Recursos

### Regras completas
- Todos os movimentos, roque (curto e longo), *en passant*, promoção (com escolha de peça)
- Xeque, xeque-mate, afogamento, empate por material insuficiente e regra dos 50 lances
- Validação de todos os lances no servidor (ninguém trapaceia)

### Estilo chess.com
- **Peças SVG** bonitas (conjunto clássico Cburnett) e tabuleiro verde
- **Animações**: peças deslizam, capturas somem, promoção com "pop", confete na vitória
- **Arrastar e soltar** as peças (ou clicar — os dois funcionam)
- **Sons** sintetizados: lance, captura, xeque, roque, promoção, fim de jogo, chat, tempo baixo
  (botão 🔊 para silenciar)
- Destaque do último lance, lances legais, rei em xeque

### Pre-move
- Quando **não é a sua vez**, você pode já deixar o próximo lance armado.
  Ele é executado automaticamente assim que o adversário jogar (se for legal).

### Relógios (tempo)
- Controles: **1+0, 2+1, 3+2, 5+0, 10+0, 15+10, 30+0** e **∞ (sem tempo)**
- Com incremento, contagem regressiva e aviso visual/sonoro quando o tempo está acabando
- Quem zera o relógio perde por tempo (empate se o adversário não tiver como dar mate)

### Chat livre
- Converse com o adversário (e espectadores) durante a partida, na aba **Chat**
- Mensagens do sistema avisam sorteio de cores, empates, desistências, etc.

### Partida
- **Oferecer/aceitar empate**, **desistir**, **reiniciar** e **revanche**
- Virar o tabuleiro, peças capturadas e vantagem material, histórico de lances
- Botão para copiar o link de convite

## Mudar a porta

```bash
PORT=8080 node server.js
```

## Dicas de rede

- Os dois dispositivos precisam estar na **mesma rede** (mesmo Wi-Fi/roteador).
- Se o amigo não conseguir abrir, o **firewall** do seu computador pode estar bloqueando
  a porta 3000. Libere-a ou desative o firewall temporariamente para testar.

## Estrutura

```
chess-pqp/
├── server.js          Servidor (HTTP + SSE, relógios, chat, ações) — sem dependências
├── public/
│   ├── index.html
│   ├── style.css
│   ├── app.js          Cliente: UI, animações, arrastar, pre-move, sons, confete
│   ├── chess.js        Motor de xadrez (regras) — compartilhado servidor/navegador
│   └── pieces/         12 peças em SVG
├── package.json
└── README.md
```
