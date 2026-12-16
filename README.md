# ♟ Xadrez 2

Jogo de xadrez completo para jogar no navegador contra um amigo na mesma rede Wi-Fi/LAN.
Visual moderno estilo chess.com, com peças SVG, animações e sons. **Sem dependências
externas** — só precisa do **Node.js** (>= 18).

Dois modos de jogo:

- **Clássico** — xadrez tradicional completo
- **⚡ Xadrez 2** — xadrez + camada de Energia que habilita poderes por peça
  ([especificação completa](xadrez-2-regras.md))

| Clássico | ⚡ Xadrez 2 |
|---|---|
| ![Modo clássico](docs/classico.png) | ![Modo Xadrez 2](docs/xadrez2.png) |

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

## ⚡ Xadrez 2 (modo com Energia e poderes)

Troque de modo no card **Modo** da barra lateral (reseta a partida). Xadrez clássico +
uma camada de **Energia** que habilita poderes — regras na íntegra em `xadrez-2-regras.md`.

**Energia** (pública, teto 5): +1 no início do seu turno; +1 por captura; +1 ao dar xeque;
+1 por peça sua em casa central (d4/e4/d5/e5) no início do turno, máx. +2 por turno.

**Poderes** (1 por turno; cada poder 1× por peça; revelados ao usar — selecione a peça e
use o painel ⚡ abaixo do tabuleiro):

| Peça | Poder | Custo | Efeito |
|---|---|---|---|
| Peão | Investida | 1 | Anda 2 casas à frente a qualquer momento (sem capturar) |
| Peão | Martírio | 2 | Armado: quem capturar este peão morre junto (menos Dama/Rei) |
| Cavalo | Salto Duplo | 2 | Dois movimentos em L no mesmo turno (pode capturar nos dois) |
| Bispo | Mudança de Cor | 3 | Anda 1 casa ortogonal, mudando a cor de atuação |
| Torre | Muralha | 2 | Barreira 🧱 em casa adjacente até o seu próximo turno |
| Dama | Domínio | 4 | Neste turno a Dama se move como Cavalo |
| Rei | Fuga Real | 3 | Troca de lugar com qualquer peça aliada (até em xeque) |

- Martírio e Muralha são **ações extras**: depois de usar, você ainda faz seu lance normal.
- **Trava de equilíbrio**: um turno com poder ativado não pode terminar em xeque-mate.
- Muralha bloqueia movimento (até roque e avanço duplo), mas **não** bloqueia linha de xeque;
  cavalos pulam por cima (sem pousar nela).
- A Investida gera alvo de *en passant* como um avanço duplo normal.

Testes do motor: `node tests/chess2.test.js` (51 casos) e `node tests/chess1-sanity.test.js`.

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
xadrez-2/
├── server.js               Servidor (HTTP + SSE, modos, relógios, chat) — sem dependências
├── public/
│   ├── index.html
│   ├── style.css
│   ├── app.js              Cliente: UI, poderes, animações, arrastar, pre-move, sons
│   ├── chess.js            Motor clássico — compartilhado servidor/navegador
│   ├── chess2.js           Motor do Xadrez 2 (energia, poderes, muralhas, mártires)
│   └── pieces/             12 peças em SVG (conjunto Cburnett)
├── tests/
│   ├── chess1-sanity.test.js   Sanidade do motor clássico
│   └── chess2.test.js          57 casos do Xadrez 2 (npm test)
├── docs/                   Screenshots
├── xadrez-2-regras.md      Especificação do modo Xadrez 2 (v0.1)
├── LICENSE                 MIT
└── package.json
```

## Testes

```bash
npm test
```
