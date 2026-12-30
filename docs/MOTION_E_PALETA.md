# AMNG · partida e paleta dos equipamentos

Decisão vigente do cliente (29/12/2026): a identidade usa **somente as cores da logo**, vermelho `#F32135` e azul `#234CF2`, sobre preto, branco e metal neutro. As sete máquinas acendem no mesmo azul. A paleta anterior, com uma cor por modelo, foi retirada.

Fonte única: `shared/miner-theme.ts` na interface e `red`/`blue` em `src/components/studio/finish.ts` no 3D. O brilho não pode ser aumentado até a cor clarear: acima de cerca de 1,0 o mapeamento de tons transforma o azul em lilás.

## Máquinas em 3D

Geometria em tempo real com three.js (`src/components/studio`), sem fotos dos fabricantes. A vitrine é uma simulação visual: não chama a API nem inicia ciclos.

| # | Passo | Onde entrou | Situação |
|---|---|---|---|
| 1 | Ruído procedural | pintura, plástico, alumínio, placas | sutil: produto novo |
| 2 | Relevo | pintura eletrostática e plástico injetado | aplicado |
| 3 | Rugosidade | faixa própria para cromo, acetinado, pintura, plástico e borracha | aplicado |
| 4 | Oclusão | aba da tampa, dobras, parafusos, pés no piso | aplicado, em texturas prontas |
| 5 | Ambiente | estúdio com a parede, a lâmpada e a linha vermelha da foto da sala | aplicado |
| 6 | Sombra suave | piso, com luzes de tamanho real | aplicado, calculado por `scripts/studio/bake_floor.py` |
| 7 | Reflexo planar | concreto polido | aplicado; é o primeiro a sair se faltar desempenho |
| 8 | Dispersão na superfície | não há material natural; pás translúcidas recebem a luz do anel | trocado |
| 9 | Partículas | poeira puxada pelas ventoinhas, só com a máquina ligada | sutil |
| 10 | Luz volumétrica | ar iluminado diante das grades | sutil |
| 11 | Desfoque de movimento | pás: rastros e depois disco contínuo, obturador de 1/48 s | aplicado |
| 12 | Tratamento de cor | mesmo grão sobre foto e 3D, tons neutros | sutil: cor de marca |

Para conferir um passo: `npm run dev:web` e abra `/render.html?room&off=reflection`. As chaves estão em `passes`, em `realism.ts`. Ao mudar medidas em `catalog.ts` ou materiais, rode `scripts/studio/bake_floor.py` e `scripts/studio/render_posters.py`.

### Partida de cada máquina

As sequências ficam em `src/components/studio/ignition.ts`: planos de câmera, ordem das ventoinhas, jeito de a luz correr pelo anel e peso dos rotores. Os tempos são frações, então valem para a vitrine (4,6 s) e para a ativação confirmada (3,6 s). `tests/ignition.test.ts` confere que a câmera não dá salto e que tudo acende a tempo.

| Máquina | Partida |
|---|---|
| Avalon A1566 | clássica: close na chave, painel de LEDs, ventoinhas, perfil |
| VolcMiner D1 | erupção: da tomada, câmera e luz sobem juntas, com tranco |
| IceRiver AL3 | geada: da chapa às ventoinhas, luz lenta pelo anel |
| Antminer KA3 | turbina: as três ventoinhas da fonte em cascata, depois as grandes |
| Antminer K7 | sincronia: vista de cima, a câmera desce e tudo acende junto |
| Jasminer X16 | varredura: a luz desce atrás da tela, sem vibração |
| Goldshell SC Box | giro completo da máquina, acendendo na volta |

Movimento: chave com mola, LEDs que falham antes de firmar, ventoinhas com inércia e parada longa, leve vibração do gabinete, vista explodida em ordem de desmontagem e impulso ao soltar o arrasto.

## Sequência

1. `READY`: foto desligada, botão para ativar; nenhum hashrate físico é presumido.
2. Solicitação: botão bloqueado enquanto a API confirma. Falha mantém a máquina desligada e apresenta a mensagem retornada.
3. Resposta confirmada `MINING`: inicia a partida de 3,6 segundos: chave, LEDs, anéis de luz e aceleração das ventoinhas.
4. Estado ativo: imagem ligada persiste após a partida e após reabrir a página, a partir do ciclo retornado pelo servidor.
5. Encerramento: contrato expirado/cancelado aparece encerrado. Ciclo concluído permite nova ativação apenas quando houver 24 horas elegíveis no contrato.
6. `PAUSED`: a máquina aparece desligada sobre uma base dessaturada, com o aviso "Máquina desligada · tempo congelado" e o anel de progresso parado no ponto da pausa. O botão passa a oferecer **Religar máquina**.

O comando **Pausar ciclo** desliga a máquina e congela o tempo restante do ciclo confirmado; não há apresentação de partida nem crédito enquanto ela estiver desligada. **Religar máquina** retoma o mesmo ciclo e reproduz a partida completa de 3,6 segundos, sempre a partir da confirmação do servidor — a mesma sequência da primeira ativação, sem botão separado de revisão. Em `prefers-reduced-motion`, a retomada aplica a imagem ligada imediatamente.

## Continuidade visual e desempenho

- Antes de o WebGL carregar, ou sem ele, aparecem imagens geradas a partir dos próprios modelos, ligadas e desligadas.
- Os ativos ligados do catálogo desligado só são carregados ao precisar deles. A área de controle é carregada por rota; o motor 3D não entra na abertura inicial do dashboard.
- WebGL usa densidade limitada e pausa quando a página está oculta ou a área sai da tela. Sob carga contínua, sai primeiro o reflexo do piso e depois cai a resolução; se nada disso acelerar, a tela é que tem o limite, e a qualidade volta ao máximo.
- `prefers-reduced-motion` usa estado estático e transição breve; interrompe partículas, ventiladores ornamentais e pulsos contínuos.

## Autoridade do estado

POST de ativação valida uma chave idempotente e vincula seu resultado ao ciclo original. Reutilizar a chave após encerrar esse ciclo não inicia outro. Ciclos e créditos continuam transacionados no backend.

Luzes e movimento são uma representação do contrato Cloud. Temperatura, watts, hashrate físico e estado do hardware permanecem indisponíveis sem fonte operacional.
