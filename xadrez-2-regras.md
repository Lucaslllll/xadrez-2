# Xadrez 2 — Especificação de regras (v0.1)

Xadrez clássico + uma camada de **Energia** que habilita poderes. Todas as regras do xadrez padrão (movimento, roque, en passant, xeque, xeque-mate, empate) continuam valendo, salvo onde este documento disser o contrário.

Escopo da v0.1: Energia, poderes por peça, casas centrais, trava de equilíbrio. Itens da seção 8 ficam para a v0.2.

---

## 1. Energia

| Regra | Valor |
|---|---|
| Energia inicial | 0 |
| Ganho por turno | +1 no início do turno do jogador |
| Bônus por captura | +1 (ao capturar uma peça) |
| Bônus por xeque | +1 (ao dar xeque) |
| Bônus por casa central | +1 (ver seção 3) |
| Máximo acumulado | 5 (o excedente é perdido) |

- Energia é por jogador, pública e visível para os dois lados.
- Usar um poder gasta Energia imediatamente.
- Um poder é uma **ação extra** dentro do turno, salvo indicação no próprio poder. O jogador ainda faz seu movimento normal, exceto onde o poder substitui o movimento.
- Máximo de **1 poder por turno**.

## 2. Poderes

Cada poder pode ser usado **uma vez por peça por partida**, salvo indicação. Ao ser ativado, é **revelado** ao adversário (log + indicação visual).

| Peça | Poder | Custo | Efeito |
|---|---|---|---|
| Peão | **Investida** | 1 | Anda 2 casas à frente em qualquer momento (não só no primeiro movimento). As duas casas precisam estar livres. Não captura. |
| Peão | **Martírio** | 2 | Passivo ativado de antemão: quando este peão for capturado, a peça que o capturou também é removida. Não afeta Dama nem Rei. |
| Cavalo | **Salto Duplo** | 2 | Faz dois movimentos em L consecutivos no mesmo turno. Pode capturar no primeiro e/ou no segundo. |
| Bispo | **Mudança de Cor** | 3 | Move-se 1 casa em qualquer direção, ficando numa casa da cor oposta. Passa a ser um bispo dessa cor dali em diante. |
| Torre | **Muralha** | 2 | Cria uma barreira em uma casa vazia adjacente. Dura até o início do próximo turno do dono. Nenhuma peça entra nem atravessa a casa. |
| Dama | **Domínio** | 4 | Neste turno, a Dama também pode se mover como Cavalo (substitui o movimento normal do turno). |
| Rei | **Fuga Real** | 3 | Troca de lugar com qualquer peça aliada, mesmo estando em xeque. A posição resultante não pode deixar o Rei em xeque. |

Notas:
- Martírio é "armado" pagando o custo; o efeito dispara quando a captura acontecer, e a peça só consome o uso quando dispara.
- Poderes não alteram o valor de Energia máximo nem os bônus.

## 3. Casas centrais

As 4 casas centrais (d4, e4, d5, e5) dão **+1 Energia** a quem tiver uma peça nelas **no início do próprio turno**.

- O bônus vale por casa ocupada, mas é limitado a **+2 por turno**.
- O bônus soma com o +1 de turno e é limitado pelo máximo de 5.

## 4. Travas de equilíbrio (obrigatórias)

1. **Sem xeque-mate no mesmo turno do poder.** Um poder ativado no turno não pode ser o que entrega o xeque-mate nesse mesmo turno. Se o resultado fosse mate, o movimento é ilegal.
2. **Poderes são revelados** ao serem usados.
3. **Meta de balanceamento:** em simulação com bots (mínimo 1000 partidas), brancas e pretas devem ficar entre **48% e 52%** de vitórias. Fora disso, ajustar custos antes de adicionar regras.

## 5. Ordem de resolução de um turno

1. Início do turno: ganha +1 Energia + bônus das casas centrais (respeitando o teto de 5).
2. (Opcional) Ativa 1 poder, pagando o custo.
3. Executa o movimento normal (ou o movimento do poder, quando o poder o substitui).
4. Resolve capturas e efeitos passivos (ex.: Martírio).
5. Aplica bônus de captura e de xeque.
6. Verifica fim de jogo.

## 6. Casos de borda a decidir na implementação

Sugestão de comportamento padrão, mudar se o playtest mostrar problema:

- **Salto Duplo e xeque:** a posição só precisa ser legal ao final dos dois saltos (o Rei do dono não pode terminar em xeque).
- **Muralha e xeque:** uma casa com Muralha não bloqueia a linha de xeque, mas nenhuma peça pode ocupá-la ou atravessá-la. Revisar se isso gera casos estranhos.
- **Fuga Real e roque:** usar Fuga Real conta como movimento do Rei para fins de perder o direito ao roque.
- **Mudança de Cor:** o movimento de 1 casa não pode capturar.
- **Empate:** a regra dos 50 lances e a repetição tripla continuam valendo; poderes e Energia entram no estado da posição para a repetição.

## 7. Dados que o estado do jogo precisa guardar

- Energia de cada jogador
- Poderes já usados por peça
- Martírio armado (por peão)
- Muralhas ativas e quando expiram
- Log de poderes revelados (para a UI do adversário)

## 8. Fora do escopo da v0.1 (ideias para a v0.2)

- **Peças novas:** Arqueiro (captura a 2 casas em linha reta sem se mover), Guardião (protege adjacentes de capturas por peão), Mago (troca de lugar com aliado em até 3 casas).
- **Terreno instável:** a cada 10 turnos uma casa das bordas vira buraco.
- **Promoção para peças novas.**
- **Vitórias alternativas:** Coroação (Rei na última fileira inimiga) e Esgotamento (sem Energia e sem movimentos legais).

Recomendação: validar o núcleo (Energia + 7 poderes + casas centrais) com bots e playtest antes de adicionar qualquer item da seção 8.

---

## Notas da implementação v0.1 (decisões de borda adotadas)

- As brancas recebem o +1 do primeiro turno já na criação da partida (energia inicial efetiva: brancas 1, pretas 0).
- A Investida gera alvo de *en passant* como um avanço duplo normal e conta como lance de peão para a regra dos 50 lances.
- Martírio e Muralha são ações extras: o turno só passa depois do lance normal do jogador (estado "mustMove").
- Cavalo sobrevoa Muralha, mas não pode pousar nela; o roque é bloqueado se houver Muralha no caminho do rei ou da torre.
- Mudança de Cor: 1 casa ortogonal (é o que muda a cor da casa), apenas para casa vazia.
- Fuga Real perde os dois direitos de roque; a torre trocada perde o dela; proibido trocar com peão quando o rei está na fileira de promoção desse peão.
- Se o 1º salto do Salto Duplo capturar um peão com Martírio, o cavalo morre e o lance termina ali.
- Capturador que ia promover ao capturar um mártir morre sem promover; Dama e Rei capturam mártires sem morrer.
- Anti-travamento: se o jogador está em "mustMove" e todos os lances legais dariam mate, a trava de mate é dispensada.
- Empate por repetição tripla ainda não existe na v0.1 (nem no modo clássico deste projeto).
