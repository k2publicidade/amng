# AMNG · partida e paleta dos equipamentos

Decisão vigente do cliente (30/12/2026): a interface continua usando **somente as cores da logo**, vermelho `#F32135` e azul `#234CF2`, sobre preto, branco e metal neutro. O LED de cada máquina, porém, tem **cor própria**, para que a ativação de uma nunca pareça a da outra.

| Máquina | LED |
|---|---|
| Avalon A1566 | laranja `#FF7818` |
| VolcMiner D1 | vermelho `#FF2230` |
| IceRiver AL3 | ciano `#19D3FF` |
| Antminer KA3 | violeta `#C43BFF` |
| Antminer K7 | verde `#2DFF6A` |
| Jasminer X16 | branco frio `#E6EEFF` |
| Goldshell SC Box | azul `#2F5BFF` |

Fonte: campo `led` em `src/components/studio/catalog.ts` (3D ao vivo) e `GLOW` em `scripts/studio/film.py` (filmes). A interface segue em `shared/miner-theme.ts`.

## Máquinas

Os equipamentos são um estudo de desenho próprio, sem fotos nem medidas dos fabricantes. A vitrine é uma simulação visual: não chama a API nem inicia ciclos.

Cada máquina existe em duas formas, com a mesma geometria:

1. **Filme**, o que se vê ao abrir, ligar e deixar ligada. Renderizado no Blender (Cycles) numa sala única: imagem desligada, imagem ligada, partida de 4,6 s e funcionamento em laço de 4 s, em `public/assets/studio/film`. Componente `Film.tsx`.
2. **Modelo ao vivo**, em three.js, que assume quando alguém arrasta, amplia ou abre a vista explodida (`useHands.ts`). Carrega em segundo plano e fica pausado enquanto o filme está na tela.

Sem WebGL, o filme continua funcionando. Com `prefers-reduced-motion`, ficam só as imagens. Se o navegador recusar o vídeo, permanece a imagem ligada.

### Como refazer os filmes

Com `npm run dev:web` aberto, `/export.html` devolve cada máquina em GLB (`window.glb(id)`). Depois:

    pip install bpy numpy pillow OpenEXR
    python scripts/studio/marks.py <pasta das texturas>
    python scripts/studio/plates.py <pasta glb> <camadas/id> <id> --only hero --size 1760x880 --samples 28
    python scripts/studio/film.py <camadas/id> public/assets/studio/film <id>
    python scripts/studio/plates.py <pasta glb> <recortes/id> <id> --cut 1000 --samples 20
    python scripts/studio/film.py <recortes/id>/cut.npz public/assets/studio <id>

`plates.py` grava cada anel de LED e cada luz indicadora em camada própria. `film.py` tinge, acende e anima essas camadas, então mudar cor, ordem ou ritmo da partida não exige renderizar de novo. Os tempos de `SCORE` acompanham `ignition.ts`. `marks.py` desenha o mapa de uso (riscos em feixe, digitais, marcas de pano e poeira) que `plates.py` aplica sobre as chapas.

Texturas fotografadas e ambiente, todos CC0: concreto de Dimitrios Savva e corredor da Poly Haven; metais `Metal009` e `Metal035` da ambientCG.

### Partida de cada máquina

As sequências ficam em `src/components/studio/ignition.ts` (ao vivo) e em `SCORE`, de `film.py` (filmes): planos de câmera, ordem das ventoinhas, jeito de a luz correr pelo anel e peso dos rotores. Os tempos são frações, então valem para a vitrine (4,6 s) e para a ativação confirmada (3,6 s). `tests/ignition.test.ts` confere que a câmera não dá salto e que tudo acende a tempo.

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

- A imagem da cena abre a página; o vídeo da partida é baixado para a máquina selecionada, e o 3D só depois de a página sossegar ou quando alguém chega perto.
- Miniaturas, planos e cartões usam recortes com fundo transparente das mesmas máquinas.
- Os ativos ligados do catálogo desligado só são carregados ao precisar deles. A área de controle é carregada por rota; o motor 3D não entra na abertura inicial do dashboard.
- WebGL usa densidade limitada e pausa quando a página está oculta ou a área sai da tela. Sob carga contínua, sai primeiro o reflexo do piso e depois cai a resolução; se nada disso acelerar, a tela é que tem o limite, e a qualidade volta ao máximo.
- `prefers-reduced-motion` usa estado estático e transição breve; interrompe partículas, ventiladores ornamentais e pulsos contínuos.

## Autoridade do estado

POST de ativação valida uma chave idempotente e vincula seu resultado ao ciclo original. Reutilizar a chave após encerrar esse ciclo não inicia outro. Ciclos e créditos continuam transacionados no backend.

Luzes e movimento são uma representação do contrato Cloud. Temperatura, watts, hashrate físico e estado do hardware permanecem indisponíveis sem fonte operacional.
