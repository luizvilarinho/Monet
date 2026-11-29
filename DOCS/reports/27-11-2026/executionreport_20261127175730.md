# Execution Report

## Documents
- Task report: `DOCS/reports/27-11-2026/taskreport_20261127175218.md`
- Execution report: `DOCS/reports/27-11-2026/executionreport_20261127175730.md`
- Estudo (base do escopo): `DOCS/features/youtube_study.md`
- Explorer reports (feitos no estudo, reaproveitados): `DOCS/reports/27-11-2026/explorerreport_20261127154846_code.md`, `DOCS/reports/27-11-2026/explorerreport_20261127155225_transcript.md`, `DOCS/reports/27-11-2026/explorerreport_20261127161430_player.md`
- UX report (feito no estudo, reaproveitado): `DOCS/reports/27-11-2026/uxreport_20261127162656.md`
- Proof report (fase 0): `DOCS/reports/27-11-2026/proofreport_20261127180200.md`
- Plan report: `DOCS/reports/27-11-2026/planreport_20261127181255.md`
- Review report: `DOCS/reports/29-11-2026/reviewreport_20261129010132.md`

## Sessions

### Orchestrator — abertura — 20261127175730
- Summary: o Coordenador respondeu ao estudo com "pode implementar todas as etapas com as recomendações - faça uma branch nova a partir da feat/language-study - se houver impedimentos avise". A branch `feat/youtube-video` foi criada de `feat/language-study` (`522c78e`, árvore limpa). O Task Report registra as quatro fases com as recomendações de D1 a D13.
- Inputs:
  - `DOCS/features/youtube_study.md`
  - `DOCS/reports/27-11-2026/taskreport_20261127175218.md`
- Decision: a mensagem do Coordenador foi tomada como aprovação explícita da execução; o Task Report foi escrito como registro do entendimento, sem nova parada. A exploração do estudo é reaproveitada (sem novo `explorerAgent`). A fase 0 começa pela prova do player num build separado (identificador próprio, pasta de build fora do projeto), porque o app de desenvolvimento do Coordenador está aberto. O `plannerAgent` roda em paralelo à prova. Impedimentos conhecidos de saída: as provas pagas (passe de pontuação e tempo na transcrição) ficam para o Coordenador rodar no app; o binário do `yt-dlp` não é trocado pelos agentes.
- Next step: prova R0.1 e `plannerAgent`.

### PlannerAgent — 20261127182709
- Summary: plano das fases 1 a 3 em dez fatias sequenciais e 46 etapas, com os contratos comuns definidos uma vez (arquivo `books/<id>.video.json` com as palavras e os tempos, colunas `books.resume_sec`/`books.video_id` e `mincer_items.study`, item `youtube_study` e seus estados, comandos `video_study_*` e `ytdlp_*`, interface do player, âncora de vídeo, DOM da transcrição), a lista dos 21 pontos que tratam "não é EPUB" como PDF ou enumeram formatos, o desenho do atualizador do `yt-dlp` (cópia em `appData/sidecars`, hash conferido, volta à versão do instalador) e o mapa dos testes de R4.2. O relatório das provas da fase 0 apareceu durante o planejamento e foi incorporado: comando novo também em `permissions/app-commands.toml`, opções do `yt-dlp` do Mincer nas legendas, regras da dublagem automática, eventos `aAppend` ignorados, conserto do foco. Só leitura de código; nenhum código alterado, nenhuma chamada de rede.
- Pontos para o Orquestrador decidir antes de executar (seção 0 do plano): o tempo na transcrição só no caminho de estudo (A1); sem "Add punctuation" depois (A2); "Study in Library" do Mincer não reaproveita o texto sem tempo (A3); sem "Open" enquanto prepara (A4); ao vivo recusado na linha, não no painel (A5); itens de estudo fora do histórico do Mincer (A9); conferência do passe de pontuação por alinhamento, com limiar de 90% por janela (A11); frases e parágrafos calculados ao abrir, não gravados no arquivo (A12).
- Dúvidas abertas (seção 8): nomes exatos de alguns campos do JSON do `yt-dlp` (D1); língua de vídeo com legenda do autor e sem faixa `-orig` (D2); nome do campo de preço no catálogo de transcrição do OpenRouter, sem o qual a etapa 38 não roda (D3); nomes dos arquivos do release do `yt-dlp` (D4); formato da resposta com tempo do OpenRouter, que é a prova paga (D5).
- Output: `DOCS/reports/27-11-2026/planreport_20261127181255.md`

### Orchestrator — decisão — 20261127181729
- Summary: fase 0 concluída (R0.1 e R0.2). No WebView2 do app, em modo de produção, o player carrega sem o erro 153, responde às mensagens (posição a cada 267 ms, saltar, velocidade, pausar) e o teclado volta ao app com `iframe.blur()` mais `window.focus()`. As legendas baixam com as opções do Mincer em 3 a 6 s. **Uma das quatro verificações do player falhou:** a página dentro do quadro alcançava os comandos próprios do app (os de plugin eram recusados), porque o Tauri só aplica o ACL aos comandos do app quando existe um manifesto de permissões do app. Achado novo: dublagem automática do YouTube (duas faixas `-orig`; o campo `language` traz a língua da dublagem).
- Inputs:
  - `DOCS/reports/27-11-2026/proofreport_20261127180200.md`
- Decision: o conserto do controle de acesso virou a fatia S0, pré-requisito do player, isolada e reversível. É um acréscimo ao Task Report (que dizia "se falhar, o processo para"): o Orquestrador seguiu porque o buraco só abre com o player, o conserto é o mecanismo oficial do Tauri e as fatias sem player não dependem dele; o Coordenador foi avisado na conversa e pode reverter a S0. Depois da S0, o build de prova foi refeito: os comandos do app respondem nas três janelas locais e são todos recusados dentro do quadro; o player continua carregando. As regras da dublagem foram passadas ao plano.
- Next step: fatia 1.

### CodeAgent — implementação inicial — 20261127181336
- Summary: S0. Comandos do app sob o ACL do Tauri. Criada a permissão do app `allow-app-commands` (`src-tauri/permissions/app-commands.toml`) com os 111 comandos do `generate_handler!`, liberada na capability `default` (janelas `main`, `assistant`, `keep`; só local, sem `remote`). Com o manifesto do app presente, o Tauri passa a recusar comando do app vindo de origem remota (iframe) e qualquer comando fora da lista. `build.rs` não mudou: o `tauri_build::build()` padrão já lê `src-tauri/permissions/`, e `AppManifest::commands` só geraria 111 arquivos em `permissions/autogenerated/` mais uma terceira lista. Teste Rust `tests::app_commands_match_acl_permission` em `lib.rs` compara handler × permissão nos dois sentidos e confere a permissão na capability. Contagem: 111 no handler, 111 no manifesto (`__app-acl__`), 111 liberados. `cargo check` e o teste passam; o teste falhou nos três experimentos (comando tirado, nome inexistente, capability sem a permissão), desfeitos em seguida. Uma linha de documentação em `systemSpecification.md`. Mensagem de recusa: `Command <nome> not allowed by ACL` (release) ou `<nome> not allowed on window "main", webview "main", URL: <origem> … allowed on: [windows: "main", "assistant", "keep", URL: local]` (debug).
- Files changed:
  - src-tauri/capabilities/default.json
  - src-tauri/src/lib.rs
  - DOCS/specs/systemSpecification.md
- Files created:
  - src-tauri/permissions/app-commands.toml
- Files removed:
  - nenhum
- Left behind: `build.rs` ficou como estava (desvio do pedido, aceito pelo Orquestrador: o efeito em execução é o mesmo, conferido no build de prova). O teste não verifica ausência de `remote` nas capabilities. `systemSpecification.md` segue defasado fora da linha adicionada.

### Orchestrator — decisão — 20261127182944
- Summary: plano lido; pontos A1 a A12 e dúvidas D1 a D5 decididos.
- Inputs:
  - `DOCS/reports/27-11-2026/planreport_20261127181255.md`
- Decision:
  - **A1 a A12 aceitos como o plano descreve.** Ficam registrados como diferenças em relação ao relatório de UX: sem "Add punctuation" depois (A2; para pontuar de novo, remover e adicionar o vídeo), sem "Open" enquanto prepara (A4), "Study in Library" sem reaproveitar o texto do Mincer (A3), sem renderização por janela (A7), janela de tradução sempre abaixo do player (A8).
  - **D1 fechada** (conferido em seis vídeos): `chapters` é `null` ou uma lista de `{start_time, end_time, title}`; cada formato tem `language`, `language_preference`, `format_note`, `acodec`, `vcodec`; `live_status` de vídeo comum é `not_live`; cada faixa de `subtitles` e de `automatic_captions` é uma lista de `{ext, url, name}`, com `json3` disponível nas duas.
  - **D2:** o padrão do plano.
  - **D3 fechada** (catálogo público, sem chave): o preço está em `pricing.prompt` (texto). Na maioria dos 30 modelos é dólar por **segundo** de áudio e `pricing.completion` é `"0"` (o mais barato dá US$ 0,012 por hora). Três modelos cobram por token (`completion` diferente de zero) e dois trazem valores que não cabem como preço por segundo (0,1 e 0,36). Regra: só mostrar custo quando `completion` é zero e `prompt` é no máximo 0,001; nos outros casos, só o tempo estimado.
  - **D4 fechada:** o release de 2026-11-23 tem `yt-dlp.exe` (23,6 MB) e `SHA2-256SUMS`.
  - **D5:** fica para a prova paga; vale a saída do plano.
  - **Ambiente:** `cargo check` e `cargo test` dos agentes usam `CARGO_TARGET_DIR` fora do projeto, para não disputar a trava de build com o `tauri dev` do Coordenador.
- Next step: `codeAgent` da fatia 1.

### CodeAgent — implementação inicial — 20261127204145
- Summary: Fatia 1 (etapas 1 a 6). Item `youtube_study` na fila do Mincer: detalhes e legenda pelo `yt-dlp`, escolha da faixa, palavras com tempo, passe de pontuação com conferência, arquivo `books/<id>.video.json` e os comandos `video_study_start`, `video_study_list` e `video_study_retry`. Sem tela. O trabalho foi feito e testado numa cópia de `src-tauri` fora do repositório e gravado de uma vez, para o app do Coordenador reiniciar uma vez só. A execução foi interrompida no meio por limite de uso; na retomada conferi que nada tinha sido gravado no repositório e que a cópia de trabalho estava inteira.
  - Etapa 1: coluna `mincer_items.study` (ALTER guardado); `insert_study_queued`, `get_study`, `set_study`, `list_study_items`; `mincer_list` deixa de trazer os itens de estudo.
  - Etapa 2: `captions.rs` com `parse_info`, `choose_track` e `fetch_info`.
  - Etapa 3: `download_captions`, `parse_json3` (automática e do autor), `merge_loose_punctuation`, `needs_punctuation`.
  - Etapa 4: `punctuate.rs` com `apply_punctuation` (alinhamento pela maior subsequência comum) e `punctuate` em janelas de 1.200 palavras; `summarize` ganhou `temperature`.
  - Etapa 5: `study.rs` com o estado, o arquivo de 3.1 (escrita atômica) e o job; ramo em `jobs::run_item` e em `jobs::notify` (toast só com a janela principal fora de foco).
  - Etapa 6: os três comandos, no `generate_handler!` e em `permissions/app-commands.toml` (114 comandos nos dois).
- Contratos: 3.1, 3.3 (`study`), 3.4 e 3.5 como o plano descreve. Detalhes que ficaram diferentes do texto das etapas, sem mudar contrato:
  - `captions::spoken_language` (função nova): a língua falada, quando dá para saber. `choose_track` usa, e o job usa para preencher `video.language` também nos desfechos sem faixa (3.4 pede "a língua original quando se sabe"; a etapa 5 dizia só "a língua da faixa escolhida, ou vazio"). Sem isso a linha `other_language` nunca teria a segunda frase.
  - Marca entre colchetes: a regra vale para o segmento inteiro além da palavra. A legenda automática real traz a palavra censurada como um segmento `[ __ ]` (três pedaços), que a regra por palavra não pegava.
  - `playable_in_embed` pode vir como texto (critério): só `false` vira `embeddable: false`.
  - Prompt do passe: a função só tem o código da língua, então a primeira frase diz "The language of the transcript has the code "fr"" em vez de "in <language>".
  - `apply_punctuation` não compara uma resposta com mais que o dobro das palavras (devolve o original, zero alinhadas): limita a memória do alinhamento. O limiar de 90% é conferido com inteiros.
  - `punctuate` recebe `&mut [TimedWord]`. `video_study_retry` confere também que o id é de um item de estudo ("Item not found."). `video_study_list` devolve em `request` só `mode`, `captionLang` e `startSec`, como em 3.5 (o modelo de pontuação fica no Rust).
- Conferência com os arquivos reais (fora do repositório, por uma sonda descartável que só existiu na cópia de trabalho; só números):
  - 8 metadados lidos sem erro (2 a 4 ms cada): 6 vídeos com legenda do autor e uma faixa `-orig` escolhem a faixa do autor na língua falada; 5 a 10 capítulos em cada, em ordem; 159 chaves de faixa do autor no total, nenhuma fora do padrão `^[A-Za-z0-9-]{2,20}$`. O vídeo dublado (duas `-orig`) pede a escolha da língua com as opções do Mincer e escolhe a automática da língua original com a leitura dos clientes padrão (`language_preference` 10).
  - 5 legendas `json3`: 12.140, 11.469 e 1.497 palavras nas automáticas e 1.494 na do autor (215 blocos), em 25 ms no arquivo de 1,3 MB. Em todas: inícios não decrescentes, fim nunca antes do início nem depois do início da seguinte, nenhuma palavra vazia ou com espaço na ponta, nenhuma marca entre colchetes restante nas faixas originais. `needs_punctuation`: verdadeiro nas duas automáticas originais (0 fim de frase), falso na do autor (88) e na automática da dublagem (771: essa faixa já vem pontuada, com os sinais como pedaços soltos).
  - Passe de pontuação com resposta simulada sobre as palavras reais (11 janelas no vídeo de 93 min, cerca de 30 ms de conferência por janela em build de debug): resposta fiel alinha 100%; resposta com palavra sumida, trocada e inventada alinha 95,5% e a lista sai com o mesmo tamanho e as mesmas letras em toda posição.
- Comandos (com `CARGO_TARGET_DIR` fora do projeto): `cargo check` sem avisos; `cargo test … -- mincer app_commands` 58 passando (39 novos: 20 em `captions`, 11 em `punctuate`, 8 em `study`; 19 já existentes, entre eles `app_commands_match_acl_permission`); suíte Rust inteira 169 passando, 3 ignorados. Clippy sem aviso nos arquivos novos. TypeScript não foi tocado.
- Files changed:
  - src-tauri/src/documents.rs
  - src-tauri/src/books.rs
  - src-tauri/src/lib.rs
  - src-tauri/src/mincer/mod.rs
  - src-tauri/src/mincer/db.rs
  - src-tauri/src/mincer/jobs.rs
  - src-tauri/src/mincer/summarize.rs
  - src-tauri/src/mincer/youtube.rs
  - src-tauri/permissions/app-commands.toml
- Files created:
  - src-tauri/src/mincer/captions.rs
  - src-tauri/src/mincer/punctuate.rs
  - src-tauri/src/mincer/study.rs
- Files removed:
  - nenhum
- Left behind:
  - Nada rodou contra a rede: `fetch_info`, `download_captions` e a chamada do passe de pontuação só foram compilados. A prova real (um vídeo com legenda do autor, um só com automática, o dublado, um ao vivo) é do Coordenador, pela fatia 3.
  - A linha em preparo só recebe o título e o canal no próximo evento do Mincer (o job grava `video` e o título, mas não avisa a tela). Um `mincer://changed` depois de gravar `video` resolveria em uma linha; não fiz porque o plano não pede evento no meio do job.
  - Sinais soltos ficam colados com um espaço, como 3.1 manda. Na automática da dublagem medida os sinais vêm todos soltos, então o texto sai "word ," e "word ." (2.091 palavras em 11.469). Só aparece se o usuário escolher essa faixa; se incomodar, é uma decisão de contrato.
  - Aspas retas e hífen de diálogo soltos vão sempre para a palavra anterior (a lista de sinais de abertura é a do plano).
  - Se o modelo devolver resposta vazia, a frase em `punctuationNote` é a do resumo ("…choose another summary model in Settings").
  - `video_study_retry` de um item pronto não apaga o arquivo anterior antes de rodar; se o novo desfecho for sem legenda, o arquivo velho fica até o "Remove" da linha (que chama `booksDeleteFile`).
  - `transcriptionModel` do `video_study_retry` é aceito e ignorado até a fatia 8.

### CodeAgent — implementação inicial — 20261127203320
- Summary: Fatia 2 (etapas 7 a 10), só frontend. O app passa a conhecer o formato `video`: tipo `VideoBook`, colunas `books.resume_sec` e `books.video_id` por `BOOKS_EXTRA_COLUMNS`/`addMissingColumns`, ramo próprio em `rowToBook` e em `saveBook`. `src/lib/videoTranscript.ts` lê o arquivo `books/<id>.video.json` e calcula frases e parágrafos ao abrir (por `splitSentences` no texto pontuado, por pausa no texto sem pontuação), mais `formatClock`, `outlineEntries` e `sourceLine`. Ramos de vídeo no Library (coluna Length, progresso pelo tempo, selo, confirmação de apagar), em `bookLine`, `readingText` e `bookSignal`; `bookChoices` deixa os vídeos de fora. `VideoReader` novo (barra, tamanho do texto, Open on YouTube, coluna da esquerda com Contents, folha com cabeçalho, origem do texto e avisos de pontuação e de dublagem) e `TranscriptSheet` com o DOM do contrato 3.9; o Library abre o `VideoReader` no formato `video` e o `Reader` só no `pdf`. Pontos da seção 4 tratados: 1 a 9 e 11 a 14. Nenhum contrato da seção 3 mudou. `npx tsc --noEmit` sem erro; `npm test` com 61 arquivos e 1490 testes passando (2 arquivos e 30 testes novos). Sem conferência visual: o app não foi iniciado e ainda não há como criar um vídeo pela tela.
- Files changed:
  - src/types/index.ts
  - src/storage/tauri.ts
  - src/components/Library/Library.tsx
  - src/components/Library/Library.module.css
  - src/lib/agents/agentData.ts
  - src/lib/focusMap.ts
  - src/lib/focusMap.test.ts
  - src/lib/planNotes.ts
  - src/lib/bookList.ts
  - src/lib/bookList.test.ts
- Files created:
  - src/lib/videoTranscript.ts
  - src/lib/videoTranscript.test.ts
  - src/components/VideoReader/VideoReader.tsx
  - src/components/VideoReader/VideoReader.module.css
  - src/components/VideoReader/TranscriptSheet.tsx
  - src/components/VideoReader/TranscriptSheet.test.tsx
- Files removed:
  - nenhum
- Left behind: a coluna Progress do Library (9%, sem quebra de linha) pode estourar com o tempo do vídeo na janela mínima; larguras não alteradas, decisão do Orquestrador. O alinhamento do tempo na margem da folha e o layout do leitor não foram vistos na tela. `parseVideoFile` confere também `chapters` e `source` (além do que o plano lista), para o leitor não quebrar com arquivo incompleto. O rótulo do Contents sem capítulos ganha "…" quando a frase passa de seis palavras. O `<button data-time>` é irmão do `<p>`, sem elemento envolvendo, e ainda sem `title` (fatia 4). O cabeçalho da folha fica no `VideoReader`, com título e canal do item e duração do arquivo. A aba Contents é um rótulo enquanto for a única. `PaperBookPicker` conta os vídeos ao decidir mostrar o filtro. Pontos 10 e 15 a 21 da seção 4 ficam para as fatias 3, 6 e 7, como o plano define.

### Orchestrator — decisão — 20261127204500
- Summary: fatias 1 e 2 conferidas pelo Orquestrador. As duas rodaram em paralelo (Rust e frontend, sem arquivo em comum) e foram interrompidas uma vez pelo limite de uso; retomadas, terminaram sem edição cortada. Fatia 2: `npx tsc --noEmit` limpo e `npm test` com 61 arquivos e 1490 testes, rodados de novo pelo Orquestrador.
- Decision: a fatia 3 (só frontend, escrita contra os contratos 3.4 e 3.5) foi disparada em paralelo com o fim da fatia 1, com um ajuste a mais: a coluna Progress não pode estourar na janela mínima. Da fatia 1, dois ajustes pequenos pedidos ao mesmo agente: avisar a tela (`mincer://changed`) quando os detalhes do vídeo são gravados, para a linha mostrar título e canal na hora; e trocar a frase de resposta vazia do passe de pontuação, que falava em "summary model". Ficam como estão: sinais soltos com espaço na faixa automática da dublagem, e o arquivo anterior que sobra quando um item pronto é refeito e termina sem legenda.
- Next step: prova de ponta a ponta do caminho das legendas no build de prova (sem chave), depois a fatia 4.

### CodeAgent — ajuste — 20261127204700
- Summary: dois ajustes na fatia 1, pedidos pelo Orquestrador. O job emite `mincer://changed` logo depois de gravar os detalhes do vídeo, no caminho que segue para as legendas, para a linha do Library mostrar título e canal na hora. A resposta vazia do modelo no passe de pontuação passa a gravar `The model returned an empty answer.` em `punctuationNote`; a frase do resumo do Mincer não mudou (virou a constante `summarize::NO_CONTENT`). `cargo check` sem avisos; `cargo test … -- mincer app_commands` com 59 passando (1 novo); suíte Rust inteira com 170 passando e 3 ignorados.
- Files changed:
  - src-tauri/src/mincer/study.rs
  - src-tauri/src/mincer/punctuate.rs
  - src-tauri/src/mincer/summarize.rs
- Files created:
  - nenhum
- Files removed:
  - nenhum
- Left behind: o `emit` só foi compilado; a linha atualizando na hora se confere no app.

### Orchestrator — decisão — 20261127204939
- Summary: prova de ponta a ponta da fatia 1 no build de prova, sem chave, contra vídeos públicos reais (registrada no relatório das provas). Vídeo com legenda do autor pronto em 8,8 s, arquivo com as 11 chaves do contrato; vídeo de 93 min com dublagem automática pronto em 11,4 s, com a língua original achada sozinha e `dubbed: true`; id inexistente vira erro legível em 3,1 s.
- Inputs:
  - `DOCS/reports/27-11-2026/proofreport_20261127180200.md`
- Decision: o caminho das legendas está provado de verdade; o passe de pontuação segue só com respostas simuladas até a prova paga do Coordenador.
- Next step: fatia 3 em andamento; depois a fatia 4.

### CodeAgent — implementação inicial — 20261127205515
- Summary: Fatia 3 (etapas 11 a 14), "Add video" no Library. `youtubeLink.ts` lê o link colado (hosts e formas do plano, tempo inicial, playlist, Shorts). `videoStudy.ts` traz os tipos de 3.5, os três comandos `video_study_*`, `addVideoToLibrary` (recusa vídeo repetido ou já em preparo), `registerVideoBook` (o fluxo de 3.5), `removeStudyItem`, `studyLineState`/`studyLineText` e `readyNotes`. O hook `useVideoStudy`, montado no App, relê a fila a cada `mincerJob.revision`, remove os cancelados, registra os prontos uma vez só (Set no módulo, respostas velhas ignoradas), guarda o erro de registro por item e avisa com o toast "Ready to study: … · Open". No Library: botão "Add video", painel sem modal (Enter adiciona, Esc fecha, erro com "Open" quando o vídeo já existe), linhas em preparo no topo da tabela com a etapa escrita, barra quando há total, e as ações de cada estado; faixa de aviso estendida ("Added …", língua, recados, "Open", "Change"/"Choose"); estado vazio novo; lista de livros relida em `booksRevision`. Coluna Progress: a célula passou a permitir quebra (`.cellProgress`), então o tempo do vídeo vai a duas linhas na janela mínima e as linhas de PDF e de EPUB não mudam. Nenhum contrato mudou. `npx tsc --noEmit` limpo; `npm test` com 64 arquivos e 1533 testes (43 novos).
- Files changed:
  - src/App.tsx
  - src/components/Library/Library.tsx
  - src/components/Library/Library.module.css
- Files created:
  - src/lib/youtubeLink.ts
  - src/lib/youtubeLink.test.ts
  - src/lib/videoStudy.ts
  - src/lib/videoStudy.test.ts
  - src/hooks/useVideoStudy.ts
  - src/hooks/useVideoStudy.test.tsx
- Files removed:
  - nenhum
- Left behind: diferenças do plano — o hook é chamado no App depois de `openBookInLibrary`, não na linha 506; "Add video" fica entre "Add docs folder" e "Import book"; `studyLineText` ganhou o parâmetro `registerFailed`; o nome da língua nos botões usa a chave sem `-orig` (com região, quando há); item cancelado não bloqueia readicionar o vídeo; a linha de um item que já tem livro com o mesmo id fica oculta; teste do hook fora da lista de arquivos da etapa 13. Pendências — se o `mincer_delete` falhar depois do `saveBook`, o registro é refeito no próximo início do app e zera a posição daquele vídeo; a remoção de um cancelado que falha só é tentada de novo no próximo evento da fila; `video_study_retry` manda `transcriptionModel: null` (a fatia 8 preenche no modo `audio`); a 960 px os botões Open/Edit/Delete das linhas de livro passam uns 20 px da coluna Actions (já era assim, não mexi). A conferência visual foi num HTML estático com o CSS real no Chrome headless, sem a fonte Inter; a tela no app e o fluxo com a fila ficam para o teste do Coordenador.

### CodeAgent — implementação inicial — 20261127213346
- Summary: Fatia 4 (etapas 15 a 20), player e sincronização, mais um ajuste herdado da fatia 3. Só frontend e a linha do CSP; nenhum Rust.
  - Etapa 15: o `frame-src` do CSP ganhou `https://www.youtube-nocookie.com`; nada mais mudou na linha.
  - Etapa 16: `videoPlayer.ts` (interface de 3.6, `positionNow`, `isAdDuration`) e `youtubeFramePlayer.ts` (quadro controlado por `postMessage`: `embedUrl`, `parsePlayerMessage`, `playerCommand`, aperto de mão a cada 250 ms, tempo limite de 10 s, `destroy`).
  - Etapa 17: `videoSync.ts` (`sentenceIndexAt`, `followScroll`) e `videoLayout.ts` (`videoPaneHeight`).
  - Etapa 18: coluna do meio em coluna flex: `VideoPane` (o quadro em 16:9, ou a faixa de 44 px de offline, indisponível e não embutível), `StudyStrip` (tocar e pausar, relógio que se atualiza sozinho, linha de mensagem), divisória (arrasto, setas de 12 px, duplo clique, `monet:video-split`) e a área da transcrição; "Open on YouTube" abre no tempo atual.
  - Etapa 19: `useVideoPlayback`, o único lugar que fala com o player: monta o player parado 2 s antes do ponto salvo, marca a frase por CSS Custom Highlight e o parágrafo por `data-current`, tique de 100 ms, anúncio, salto para a frase, `pause('translate')`, posição gravada a cada 5 s, ao pausar e ao sair, foco devolvido no `blur` da janela, pausa quando abre um `[aria-modal="true"]`, `retry`.
  - Etapa 20: clique na frase (espera de 250 ms; duplo clique e seleção não contam) e no tempo do parágrafo ("Play from 00:21"), Contents leva o vídeo sem tocar, Follow (ligado por padrão, desligado por rolagem do usuário ou por seleção, botão "Follow · 00:52" com a seta do lado da frase).
  - Ajuste da fatia 3: `registerVideoBook` não regrava um livro que já existe com o id do item; só tira o item da fila e devolve `null`, e o `useVideoStudy` some com a linha sem avisar nem reler os livros.
- Contratos da seção 3: a interface `VideoPlayer` (3.6), o `VideoPlayback` (3.7, sem `playRange` e `playQueue`), o DOM (3.9) e a chave `monet:video-split` (3.10) estão como o plano descreve. Na implementação por mensagens, quatro pontos ficaram além do texto de 3.6 e pedem a palavra do Orquestrador:
  - **Pedido dos eventos.** Na primeira mensagem do quadro, o player recebe dois comandos `addEventListener` (`onStateChange` e `onError`). Pelo que sei do protocolo, o player só manda esses dois a quem os pede (o `infoDelivery` e o `onReady` vêm sem pedir); sem isso o `onError` não chegaria, e um vídeo indisponível ficaria com a tela de erro do YouTube dentro do quadro e a faixa do app sem aparecer. Não foi provado no app. Se a prova mostrar que não precisa, é tirar a constante `SUBSCRIBED_EVENTS` e o laço.
  - **Hora da posição ao voltar a tocar.** Quando o status entra em `playing` sem a mensagem trazer a posição, o `receivedAt` passa a ser a hora dessa mensagem. O player só manda os campos que mudaram, então ao sair de uma pausa a posição não vem de novo: com a fórmula de `positionNow` ao pé da letra, o tempo parado entraria na conta e a marca pularia para a frente até a mensagem seguinte.
  - **Posição inicial.** `snapshot.time` nasce com o ponto pedido (`startSec`), não com zero.
  - **Tempo limite e canal.** O tempo limite vale enquanto o status for `loading` (não só "nenhuma mensagem"): um quadro que responde ao aperto de mão e nunca fica pronto também vira indisponível. O canal da mensagem só é recusado quando vem e é diferente de `widget`. O `initialDelivery` não é lido, como o contrato lista.
- Outras diferenças do plano:
  - A coluna é medida no `VideoReader` (um `ResizeObserver`), que passa a altura ao `VideoPane`: a divisória, que fica no `VideoReader`, precisa da mesma medida.
  - O relógio e o botão Follow leem a posição do hook a cada 250 ms (`usePlaybackSeconds`), em vez de assinar o player: o hook continua sendo o único que fala com ele.
  - A mensagem de conexão lenta (1,5 s em `buffering`) é contada no `StudyStrip`.
  - Depois de um salto, a marca fica na frase pedida até a posição do player chegar ao destino (300 ms sem ler nada; até 2 s enquanto a posição estiver longe do destino) e, chegando, até passar do começo da frase (o salto cai 0,15 s antes).
  - Um salto pedido com o vídeo ainda parado (Contents antes do primeiro play), com o player carregando ou sem player só marca a frase; o play seguinte, o do app ou o do próprio player, parte dela. O `seekTo` do YouTube num vídeo que não começou o faria tocar.
  - Toda gravação do item no `VideoReader` passa por `updateBook`, que atualiza a referência na hora: a posição e o tamanho do texto, gravados em seguida ao sair, não se desfazem um ao outro.
  - `overflow-anchor: none` na área da transcrição, e a frase volta à vista também quando o tamanho da letra ou a largura da coluna mudam: o ajuste automático de rolagem do navegador chegaria como rolagem do usuário e desligaria o Follow.
  - O botão Follow não aparece antes da primeira frase (não há frase para onde voltar). O fundo do lugar do vídeo usa os tokens do app, sem preto literal.
  - Atributos `data-…` estáveis para a conferência por CDP: `data-video-pane` com `data-player-status`, `data-video-frame`, `data-video-error`, `data-video-strip`, `data-video-play`, `data-video-clock`, `data-video-message`, `data-video-divider`, `data-video-transcript` com `data-follow` e `data-current-sentence`, `data-video-follow`.
- Conferência: `npx tsc --noEmit` sem erro; `npm test` com 70 arquivos e 1635 testes passando (6 arquivos e 102 testes novos: 5 em `videoPlayer`, 20 em `youtubeFramePlayer`, 10 em `videoSync`, 5 em `videoLayout`, 34 em `useVideoPlayback`, 16 em `VideoReader`, 7 em `TranscriptSheet`, 4 em `videoStudy`, 1 em `useVideoStudy`). Os testes do player usam um quadro e um player de mentira: nada carregou o YouTube. O layout foi visto num HTML estático com o CSS real no Chrome sem janela (com player, com a linha de mensagem e com a faixa de erro), fora do repositório.
- Files changed:
  - src-tauri/tauri.conf.json
  - src/components/VideoReader/VideoReader.tsx
  - src/components/VideoReader/VideoReader.module.css
  - src/components/VideoReader/TranscriptSheet.tsx
  - src/components/VideoReader/TranscriptSheet.test.tsx
  - src/lib/videoStudy.ts
  - src/lib/videoStudy.test.ts
  - src/hooks/useVideoStudy.ts
  - src/hooks/useVideoStudy.test.tsx
  - DOCS/reports/27-11-2026/planreport_20261127181255.md (status das etapas 15 a 20)
- Files created:
  - src/lib/videoPlayer.ts
  - src/lib/videoPlayer.test.ts
  - src/lib/youtubeFramePlayer.ts
  - src/lib/youtubeFramePlayer.test.ts
  - src/lib/videoSync.ts
  - src/lib/videoSync.test.ts
  - src/lib/videoLayout.ts
  - src/lib/videoLayout.test.ts
  - src/components/VideoReader/VideoPane.tsx
  - src/components/VideoReader/StudyStrip.tsx
  - src/components/VideoReader/useVideoPlayback.ts
  - src/components/VideoReader/useVideoPlayback.test.tsx
  - src/components/VideoReader/VideoReader.test.tsx
- Files removed:
  - nenhum
- Left behind:
  - Nada rodou com o player de verdade: o quadro, o aperto de mão, as mensagens, o `start` com o vídeo parado, o foco e a marca andando ficam para a conferência no build de prova. O CSP só vale em build de produção.
  - Os títulos "Play or pause (Space)" e "Follow the video again (F)" citam teclas que só a fatia 5 liga, como o plano manda escrever.
  - Tocar a partir de um ponto pedido num vídeo que nunca tocou depende de o `seekTo` seguido de `playVideo` começar nesse ponto; com anúncio antes do vídeo isso não foi observado. Durante um anúncio o leitor não manda salto nenhum.
  - Se o estado do player passar de anúncio para vídeo sem deixar de ser `playing`, um recomeço pendente (Contents antes do primeiro play) não é aplicado.
  - A linha de mensagem da faixa ocupa uns 25 px a mais quando aparece: na janela mínima, com o vídeo arrastado ao máximo, a transcrição fica com menos de 160 px enquanto a mensagem está à vista.
  - A rede só é conferida ao abrir e no "Try again" (`navigator.onLine`); uma queda no meio aparece como conexão lenta.
  - O capítulo que toca não fica marcado no Contents (não está nas etapas da fatia 4).
  - Se a remoção do item falhar também na repetição do registro, o erro fica guardado sem linha para mostrá-lo (a linha de um item que já tem livro fica oculta); a limpeza é tentada de novo no próximo início do app.

### CodeAgent — implementação inicial — 20261127220621
- Summary: Fatia 5 (etapas 21 a 24), controles de estudo e teclado, mais dois ajustes pedidos pelo Orquestrador (capítulo de preenchimento do `yt-dlp` e legenda do próprio YouTube). Só frontend; nenhum Rust, nenhum comando novo.
  - Etapa 21: `videoSync.ts` ganhou `msUntil`, `RATES` e `stepRate`. `useVideoPlayback` ganhou o fim de frase previsto (um `setTimeout` de `msUntil(fim) − 20` ms, refeito a cada posição que chega, a cada tique de 100 ms e a cada mudança de modo; o fim ganha 0,25 s no tempo por bloco), `playRange`, `stepSentence` (frase anterior e seguinte, mantendo tocar ou pausado), `replay`, Pause at end e Loop (um estado só, exclusivos; no Loop: pausa, 700 ms, volta ao começo tocando), a velocidade (`setRate` pede ao player, `rate` é o que ele informa de volta) e a frase já tratada (o play seguinte segue para a próxima).
  - Etapa 22: `StudyStrip` completa: frase anterior, repetir, tocar e pausar, frase seguinte, relógio, `Pause at end`, `Loop`, velocidade e "⋯", com os ícones e os títulos do plano. Menu de velocidade (as quatro opções, a atual com `Check`, a nota do YouTube) e menu "⋯" (origem da transcrição e data, aviso de dados, `Open on YouTube at 01:23` com o tempo acompanhando o vídeo, `Reset video size`, `Keyboard shortcuts`, que troca o conteúdo do mesmo menu pela lista, com `Back to options`). Os menus abrem para baixo, com `z-index` 1100 e altura limitada à base da janela, e fecham com Esc, clique fora e clique no player. Com a coluna abaixo de 600 px, os dois modos ficam só com o ícone e o relógio só com a posição.
  - Etapa 23: um `keydown` na janela, num lugar só (`handleKeyRef` do `VideoReader`): Espaço, ← e → (com ou sem Shift), R, Shift+R, P, F, `<`, `>` e Esc.
  - Etapa 24: `mincerRecording` chega ao `VideoReader` pelo Library e ao hook. Com a gravação em curso, o play do app (botão, Espaço, clique na frase, repetir, `playRange`) não toca e a linha de mensagem pergunta (`Play anyway` e `Cancel`); `Play anyway` vale até a gravação terminar. Com o vídeo tocando sem essa resposta (play dado no próprio player, ou gravação que começou depois), a linha mostra o mesmo aviso, sem botões e sem pausar.
  - Capítulo de preenchimento: `<Untitled Chapter N>` deixa de virar título na transcrição e entrada do Contents; o corte de parágrafo fica. Só com capítulos de preenchimento, o Contents volta às entradas de 5 minutos.
  - Legenda do próprio YouTube: `youtubeFramePlayer.ts` manda `unloadModule` `['captions']` na primeira vez que o status vira `playing` e de novo 1,5 s depois, uma vez por carga do player; depois disso não manda mais. A interface `VideoPlayer` não mudou. **O momento exato do envio ainda precisa ser conferido no app** (em especial com anúncio antes do vídeo: o status já é `playing` durante o anúncio).
- Contratos da seção 3: nenhum mudou. O `VideoPlayback` (3.7) continua com tudo o que as fatias 6 e 7 usam, nas mesmas assinaturas, e ganhou o que a etapa 21 pede sem listar: `rate`, `pauseAtEnd`, `loop`, `gap` (o silêncio entre duas voltas do Loop), `recording` (`'ask'`, `'playing'` ou `null`), `stepSentence`, `replay`, `togglePauseAtEnd`, `toggleLoop`, `setRate`, `playAnyway` e `cancelPlay`; a entrada do hook ganhou `mincerRecording`. `playRange` existe e está testado, mas nenhum controle da fatia 5 o chama (é do Listen, na fatia 7).
- Diferenças em relação ao texto do plano:
  - Linha do menu "⋯": `<sourceLine> Fetched Nov 27, 2026.`, sem o prefixo `Transcript:`. O `sourceLine` já é uma frase com ponto final, e a da legenda do autor já começa com "Transcript from…".
  - A marca não passa à frase seguinte antes do fim a respeitar, nem enquanto o vídeo está parado nesse fim. Sem isso, a margem de 0,25 s do tempo por bloco e o erro da pausa (até o player confirmá-la, o relógio local segue andando) levavam a marca à frase seguinte, e o fim já tratado se perdia: o play seguinte parava de novo no mesmo lugar.
  - No silêncio do Loop o vídeo está pausado para o player, mas o botão continua mostrando a pausa. Espaço ou o botão, ali, desfazem a volta, e o play seguinte recomeça a frase.
  - Uma pausa pedida pelo app (botão, Espaço, modal) desiste da faixa de `playRange`; uma pausa dada no próprio player não.
  - Teclado, além do plano: nada vale com um modal aberto (mesmo com o foco fora dele) nem na tela de arquivo ausente; com a tecla segurada só as setas repetem; F vale também sem player; sem player e com ele carregando, as teclas dos controles não valem; `<` e `>` partem da velocidade que o player informa e não pedem nada na ponta.
  - Num anúncio o botão de velocidade também fica desligado (o plano só deixa Espaço e Esc no teclado; o mockup deixava a velocidade ligada).
  - Com o Mincer gravando, o clique numa frase leva o vídeo à frase (pausado) e só o play espera a resposta; antes de o vídeo começar, a frase só fica marcada. Se o vídeo já toca, ir a outra frase não pergunta nada.
  - O `VideoReader` guarda qual menu está aberto (o Esc é dele); a faixa mede a altura que o menu pode ter.
- Seletores para a conferência por CDP: `data-video-prev`, `data-video-replay`, `data-video-play`, `data-video-next`, `data-video-clock`, `data-video-pause-at-end` e `data-video-loop` (com `aria-pressed`), `data-video-speed` (com `data-rate` e `aria-expanded`), `data-video-more` (com `aria-expanded`), `data-video-menu="speed|more|keys"`, `data-video-rate="0.5|0.75|1|1.25"` (com `aria-checked`), `data-video-menu-source`, `data-video-menu-item="youtube|reset|keys|back"`, `data-video-message` com `data-kind="loading|recording-ask|ad|slow|recording"`, `data-video-play-anyway`, `data-video-cancel-play`.
- Conferência: `npx tsc --noEmit` sem erro; `npm test` com 70 arquivos e 1725 testes passando (90 novos: 9 em `videoSync`, 4 em `videoTranscript`, 4 em `youtubeFramePlayer`, 41 em `useVideoPlayback`, 32 em `VideoReader`; nenhum arquivo de teste novo). Os testes usam um player de mentira e o relógio falso: nada carregou o YouTube. A faixa, os dois menus, a lista de atalhos, a pergunta do Mincer e a coluna estreita foram vistos num HTML estático com o CSS real no Chrome sem janela, fora do repositório.
- Files changed:
  - src/components/VideoReader/useVideoPlayback.ts
  - src/components/VideoReader/useVideoPlayback.test.tsx
  - src/components/VideoReader/StudyStrip.tsx
  - src/components/VideoReader/VideoReader.tsx
  - src/components/VideoReader/VideoReader.module.css
  - src/components/VideoReader/VideoReader.test.tsx
  - src/components/Library/Library.tsx
  - src/lib/videoSync.ts
  - src/lib/videoSync.test.ts
  - src/lib/videoTranscript.ts
  - src/lib/videoTranscript.test.ts
  - src/lib/youtubeFramePlayer.ts
  - src/lib/youtubeFramePlayer.test.ts
  - DOCS/reports/27-11-2026/planreport_20261127181255.md (status das etapas 21 a 24)
- Files created:
  - nenhum
- Files removed:
  - nenhum
- Left behind:
  - Nada rodou com o player de verdade: a hora da pausa no fim da frase, o Loop, a velocidade e o `unloadModule` das legendas ficam para a conferência no build de prova.
  - Repetir (R) segue o plano: volta ao começo da frase e o vídeo segue tocando. No mockup, com o vídeo parado e sem modo ligado, a frase tocava uma vez e parava. Se for esse o desejo, é trocar por `playRange(current, current)` nesse caso.
  - Frase anterior, seguinte e repetir não religam o Follow (o Task Report só lista o botão, a tecla F e o clique numa frase ou num tempo). O mockup religava.
  - A lista de atalhos geral do app (`?`, `ShortcutsOverlay`) não ganhou o grupo do vídeo: não está nas etapas da fatia 5. A lista do menu "⋯" traz só as teclas desta fatia; T, V, L e S entram com as fatias 6 e 7.
  - A altura máxima do menu é medida ao abrir; se a janela mudar de tamanho com ele aberto, vale a medida antiga até reabrir.
  - Loop na última frase: se o vídeo acabar antes do fim previsto (margem do tempo por bloco), ele termina e não volta.
  - Com a janela do app minimizada ou escondida, os temporizadores do navegador atrasam, e a pausa no fim da frase pode chegar tarde.
  - Quando a velocidade muda, a mensagem do player pode trazer a velocidade nova sem a posição: até a posição seguinte (cerca de 0,27 s), a posição calculada usa a velocidade nova para o trecho que tocou na antiga. É do `youtubeFramePlayer` (fatia 4), não mexi; a previsão do fim se corrige na mensagem seguinte.
  - O capítulo de preenchimento continua no arquivo da transcrição e nos detalhes do item (só a tela o ignora).
  - Durante um anúncio que toca antes do vídeo, o status já é `playing`: o pedido de desligar a legenda sai ali, e o módulo de legendas do vídeo pode carregar depois das duas tentativas.

### Orchestrator — decisão — 20261128014000
- Fatias 4 e 5 conferidas no build de prova (WebView2 real, app separado `com.monet.app.probe`): player abre parado no ponto salvo, sincronia, Follow, clique na frase e no tempo do parágrafo, foco volta ao app depois do clique no player, posição guardada ao voltar ao Library, Pause at end, Loop, menu de velocidade abaixo do player, teclas P/←/→/F/>/Esc, menu "⋯", legenda própria do player desligada e capítulo de preenchimento escondido. Resultado no Proof Report.
- Dúvidas da fatia 5 decididas (vão para a fatia 6): Replay com o vídeo parado toca uma frase e para; anterior, seguinte e Replay religam o Follow.
- Parte em Rust das fatias 8 e 9 disparada à parte, antes das telas, por não tocar nos arquivos da fatia 6.

### CodeAgent — implementação inicial — 20261128020054
- Summary: parte em Rust das fatias 8 e 9 (etapas 36, 37, 38 e 40). Sem tela. Trabalho feito e testado numa cópia de `src-tauri` fora do repositório; gravado no repositório em duas vezes, as duas compilando (a entrega e um ajuste de 4 linhas em `transcribe.rs`).
  - Etapa 36: `transcribe_media_timed` pede `verbose_json` com tempo por palavra e por trecho, guarda cada pedaço em `chunk_NNN.words.json` e soma 20 min por pedaço. `chunk_words` devolve a pontuação do texto às palavras (limiar de 90%); sem isso usa os trechos com palavras interpoladas, ou as palavras como vieram; texto sem nenhum tempo vira a frase de trocar de modelo, sem nova tentativa e sem cache. HTTP 400 nesse pedido vira "rejected the request for timestamps". `transcribe_media` manda o mesmo pedido de antes.
  - Etapa 37: modo `audio` em `study.rs`. `video_study_retry` exige modelo de transcrição e chave e grava o modelo no item; o job baixa o áudio, transcreve com tempo e grava o arquivo com `source.kind: "audio"`, `punctuation: "original"`, `captionLang: null`. Áudio inteiro sem fala termina em erro ("No speech was found in the audio of this video.").
  - Etapa 38: `MincerModel.pricePerSecond` (Rust e `src/lib/mincer.ts`), só quando `completion` é zero e `prompt` é maior que zero e no máximo 0,001.
  - Etapa 40: `ytdlp.rs` com `resolve` (a cópia de `appData/sidecars` vale antes da do instalador), `ytdlp_status`, `ytdlp_update` e `ytdlp_use_bundled`, no `generate_handler!` e na permissão (117 comandos nos dois). O atualizador só segue https para `github.com` e `githubusercontent.com`, confere o SHA-256 antes de gravar o arquivo, roda `--version` e só então troca.
- Diferenças do plano: `captions.rs` tocado (o enum `Timing` saiu de `study.rs` para lá; `block_words`, `keep_in_order` e `merge_loose_words` extraídas para reuso, sem mudar comportamento); `openrouter_key` e `transcription_model` de `jobs.rs` viraram `pub(crate)`; `chunk_offset_ms` sem o parâmetro `total`; pedaço sem fala não é erro e não vai para o cache; o atualizador mantém os bytes na memória e confere o hash antes de o arquivo existir no disco, com uma trava contra duas atualizações ao mesmo tempo; tempo limite de 5 minutos por pedido; `dubbed` sempre falso no modo `audio`.
- Conferência (pasta de build fora do projeto): `cargo check` sem avisos; `cargo test … -- mincer app_commands` com 85 passando (26 novos: 18 em `transcribe`, 6 em `ytdlp`, 2 em `study`); suíte Rust inteira com 196 passando e 3 ignorados; clippy sem aviso nos arquivos tocados. Sem rede, com o `yt-dlp` do repositório copiado para fora dele: `--version` devolve a versão em cerca de 1,5 s e a troca do arquivo logo depois de rodá-lo funciona. O Orquestrador repetiu `cargo test -- mincer app_commands` (85 passando) e conferiu os 117 comandos e os dois sidecars no lugar.
- Files changed:
  - src-tauri/src/mincer/transcribe.rs
  - src-tauri/src/mincer/study.rs
  - src-tauri/src/mincer/captions.rs
  - src-tauri/src/mincer/punctuate.rs
  - src-tauri/src/mincer/jobs.rs
  - src-tauri/src/mincer/mod.rs
  - src-tauri/src/lib.rs
  - src-tauri/permissions/app-commands.toml
  - src/lib/mincer.ts
- Files created:
  - src-tauri/src/mincer/ytdlp.rs
- Files removed:
  - nenhum
- Left behind:
  - Nada rodou contra a rede (o download do atualizador e o pedido com tempo só foram compilados; o formato de `words` e `segments` fica para a prova paga, e a palavra é lida só do campo `word`).
  - O alinhamento de um pedaço usa uma tabela do tamanho do pedaço ao quadrado (81 MB e 0,4 s com 4.500 palavras; 225 MB e 1,2 s no pior caso, em build de debug), momentânea e fora da worker async.
  - Um HTTP 400 por outro motivo também aparece como recusa do pedido de tempo.
  - Pedaços em cache de um modelo anterior são reaproveitados quando o modelo muda no meio.
  - `punctuation` fica "original" mesmo quando as palavras entram como vieram.
  - A cópia atualizada do `yt-dlp` continua valendo depois de uma atualização do app, até "Use the bundled version". No tempo esgotado do `--version` só o processo direto é morto.
  - Specs não atualizadas (fatia 10). Etapas 39, 41, 42 e 43 (telas) não feitas, como pedido.

### Orchestrator — decisão — 20261128233000
- A primeira execução da fatia 6 parou no meio por limite de uso do modelo. Retomada com um novo codeAgent, que parte das edições já gravadas (conferindo `git diff`, `tsc` e testes antes de seguir). O servidor de teste deixado pela execução anterior no scratchpad foi parado.

### CodeAgent — implementação inicial — 20261128235249
- Summary: telas da fatia 9 (etapas 41, 42 e 43). Só frontend; nenhum Rust e nenhum comando novo.
  - Etapa 41: `ytdlpStatus`, `ytdlpUpdate` e `ytdlpUseBundled` em `src/lib/mincer.ts` (tipo `YtDlpStatus`). Em Settings › Mincer, um bloco à parte, `YouTube downloader (yt-dlp)`, depois do bloco da gravação: linha `Version <versão> · bundled with Monet` ou `· updated` (lida por `ytdlp_status` ao abrir a seção; `unavailable` quando o binário não responde), `Update yt-dlp` (`Downloading…` e desligado durante o download), `Use the bundled version` só com a cópia atualizada, a ajuda do plano e o resultado embaixo (`Updated to version …`, `Using the bundled version (…)` ou a frase do erro do Rust).
  - Etapa 42: aba YouTube do Mincer com `Summarize | Study in Library` (o padrão do Web page), guardado no rascunho. Em `Study in Library` não há `SummaryOptions`, linha de modelos nem bloqueio por chave ou modelo; botão `Add to Library` → `addVideoToLibrary`. Sucesso limpa o campo e mostra o aviso com `Open Library`; falha mostra a mensagem, com `Open` quando há livro. Nada é selecionado no histórico. `Mincer` ganhou `onOpenLibrary` e `onOpenBook`, e o `App` passa `() => setActiveMode('library')` e `openBookInLibrary`.
  - Etapa 43: `Study in Library` (ícone `Books`, com o título do plano) na barra de ações de um item `youtube` pronto e com `source`; o resultado fica numa linha abaixo das ações (a mesma classe da linha de "Saved to"), com `Open Library` ou `Open`.
- Diferença do plano: com link de vídeo dentro de uma playlist, o aviso de sucesso (nas duas telas) acrescenta `Only this video was added, not the playlist.`, a mesma frase do Library.
- Conferência: `npx tsc --noEmit` sem erro; testes novos dos três componentes (15 passando: 5 do bloco do yt-dlp, 7 da aba YouTube, 3 do item), com o Rust e a entrada no Library simulados. Nenhum teste chama `ytdlp_update` de verdade; nada rodou no app.
- Files changed:
  - src/lib/mincer.ts
  - src/components/Settings/SettingsModal.tsx
  - src/components/Mincer/MincerNew.tsx
  - src/components/Mincer/Mincer.tsx
  - src/components/Mincer/MincerItemView.tsx
  - src/App.tsx
- Files created:
  - src/components/Settings/SettingsModal.test.tsx
  - src/components/Mincer/MincerNew.test.tsx
  - src/components/Mincer/MincerItemView.test.tsx
- Files removed:
  - nenhum
- Left behind:
  - Não conferido no app: o download real do `yt-dlp` (pelo clique do Coordenador), a volta à versão do instalador e o caminho Mincer → Library com um vídeo de verdade ficam para o roteiro (etapa 46, item k).
  - Se a seção for reaberta durante um download, a leitura de `ytdlp_status` pode mostrar a versão antiga até o download terminar (a resposta do Update corrige a linha).
  - O resultado do "Study in Library" na tela New some ao trocar de aba ou de modo, e não sobrevive à remontagem da tela.
  - Specs não atualizadas (fatia 10).

### Orchestrator — decisão — 20261128235500
- Telas da fatia 9 aceitas. Orquestrador repetiu `npx vitest run src/components/Settings src/components/Mincer`: 3 arquivos, 15 testes passando.
- A frase `Only this video was added, not the playlist.` no aviso do Mincer fica (é a mesma do Library). "Already in your Library: …" continua na cor de erro, igual ao Library.
- Etapa 39 e fatia 7 aguardam a fatia 6, porque tocam em `Library.tsx` e `VideoReader.tsx`.

### CodeAgent — implementação inicial (retomada) — 20261128235437
- Summary: Fatia 6 (etapas 25 a 28), Chat, Notes e seleção, mais os dois ajustes da fatia 5 decididos pelo Coordenador. Retomada da execução interrompida: conferi o que estava gravado (`git diff` dos componentes do Reader, `tsc`, os testes tocados e as duas passadas do harness) e estava completo e certo; nesta sessão só corrigi o arranjo de uma conferência do harness (fora do repositório) e marquei o plano. Só frontend; nenhum Rust.
  - Etapa 25: `buildReaderContext` ganhou `labels?` (sem a prop a saída é a de hoje; com ela e sem texto, `Transcript on screen: unavailable.`, sem falar de PDF escaneado). `ReaderChatPanel` (`sourceNoun`, `contextLabels`), `ReaderNotesPanel` e `QuoteToNoteModal` (`sourceNoun`) com os textos do plano; também os rótulos `Video chat`, `Video notes`, `Video documents`, `Video memory` e o título do chip "AI sees" no vídeo (sem grifos).
  - Etapa 26: props do plano no `VideoReader` (o Library já repassa); botões `Chat` e `Notes` na barra (clicar na aba aberta fecha a coluna); painéis sempre montados; `useBookQuotes`, `useReaderToast` e `QuoteToNoteModal`; `fitColumns` em `videoLayout.ts` aplicado ao abrir uma coluna, ao encolher a janela e ao alargar a da direita, com o toast `Chat closed…`/`Notes closed…`. Chaves `monet:reader-chat-open` e `monet:reader-side-tab` reaproveitadas.
  - Etapa 27: `videoSelection.ts` (`readSelection`, `rangeForWords`) e a barra `Copy` · `Add to note` · `Ask AI`, posicionada por `placeSelectionToolbar` dentro da área da transcrição (rola com o texto e é cortada por ela; nunca sobre a faixa nem sobre o vídeo); some com Esc, clique fora e seleção vazia. Citação com `page` = segundo inteiro do início da primeira frase e rótulo `formatClock` (3.8).
  - Etapa 28: trecho visível por busca binária nos `<span data-s>` (medido 300 ms depois da última rolagem e quando a área muda de tamanho), `passageText` com orçamento de 2.400 caracteres estendendo para trás, `positionLabel` `00:21–01:24 of 02:42`, chip `00:21–01:24` (antes da primeira medida, só a posição do vídeo); `toolsOn` e `useReaderTeacher` com `pageItems: []`.
  - Ajustes da fatia 5: "Replay" com o vídeo parado toca a frase uma vez e para no fim dela (`playRange(current, current)`; tocando, ou com o Loop ligado, recomeça a frase e segue); frase anterior, seguinte e repetir (botões, setas e R) religam o Follow. Shift+R (Loop) não mexe no Follow.
- Diferenças do plano (contratos):
  - `readSelection` e `rangeForWords` recebem também `words: VideoWordTuple[]` (3º parâmetro): uma palavra pode ter espaço dentro (o sinal solto colado, 3.1), então o índice da palavra não sai só do texto da frase.
  - A barra de seleção usa `z-index: 6` (o mesmo padrão da barra do `EpubReader`), não > 1000: ela vive dentro da área da transcrição, que a corta, então não cobre a faixa, o vídeo nem os painéis. Os menus da faixa continuam em 1100.
- Conferência:
  - `npx tsc --noEmit` sem erro. `npm test`: com a fatia 6 sozinha, 71 arquivos e 1786 testes (61 novos, 1 arquivo novo: 16 em `videoSelection`, 6 em `fitColumns`, 4 em `passageText`, 2 em `readerContext`, 1 em `ReaderNotesPanel`, o resto em `VideoReader` e `useVideoPlayback`); na árvore final, com os testes das telas da fatia 9 gravados ao mesmo tempo por outro agente, 74 arquivos e 1801 testes, todos passando.
  - Tela (harness no scratchpad: Vite com o `VideoReader` de verdade, player e Tauri de mentira, Edge sem janela por CDP, mouse de verdade, texto inventado): 42 conferências passando — seleção por arrasto e por duplo clique, barra acima ou abaixo da seleção e sempre dentro da área, clique na barra sem desfazer a seleção, Esc, clique dentro da seleção, barra cortada ao rolar; Ask AI (citação `> "…"` e `> — 00:10` no campo, chat aberto, chip `AI sees: 00:04–00:53`, textos do vídeo no painel); Add to note com e sem nota vinculada (`— *Título*, 00:29`, toast com Open e Undo, modal "Add quote to note"); chip que muda depois de a rolagem parar e trecho igual às frases na tela; colunas a 960 e 1280 e ao encolher a janela, com os dois toasts; replay parado (seek, play, uma pausa no fim da mesma frase) e tocando; os três botões religando o Follow; modal aberto pelo chat pausando o vídeo; Espaço no campo do chat sem tocar o vídeo; nenhum erro no console. Uma conferência (barra abaixo da seleção na primeira linha) falhava porque o arrasto começava 13 px abaixo da borda da área e o próprio navegador rolava a área durante a seleção (nenhum código do app rolou: conferido trocando `scrollTo`/`scrollTop`); com a linha 16 px abaixo da borda passa.
- Files changed:
  - src/components/Reader/readerContext.ts
  - src/components/Reader/readerContext.test.ts
  - src/components/Reader/ReaderChatPanel.tsx
  - src/components/Reader/ReaderNotesPanel.tsx
  - src/components/Reader/ReaderNotesPanel.test.tsx
  - src/components/Reader/QuoteToNoteModal.tsx
  - src/components/VideoReader/VideoReader.tsx
  - src/components/VideoReader/VideoReader.module.css
  - src/components/VideoReader/VideoReader.test.tsx
  - src/components/VideoReader/StudyStrip.tsx
  - src/components/VideoReader/useVideoPlayback.ts
  - src/components/VideoReader/useVideoPlayback.test.tsx
  - src/lib/videoLayout.ts
  - src/lib/videoLayout.test.ts
  - src/lib/videoTranscript.ts
  - src/lib/videoTranscript.test.ts
  - src/components/Library/Library.tsx
  - DOCS/reports/27-11-2026/planreport_20261127181255.md (status das etapas 25 a 28)
- Files created:
  - src/lib/videoSelection.ts
  - src/lib/videoSelection.test.ts
- Files removed:
  - nenhum
- Left behind:
  - Nada rodou no app nem com o player de verdade: o chat respondendo (sem chamada paga), o professor ligado num vídeo de outra língua com o perfil real e a seleção no WebView2 ficam para o teste do Coordenador.
  - `rangeForWords` está pronto e testado, mas nada o usa ainda (é das marcas e do vocabulário, fatia 7).
  - O `pageNum` do chat é lido a cada render do leitor (que acompanha a troca de frase), não a cada tique; o rótulo que a IA vê é o do trecho na tela, não esse número.
  - A lista de atalhos do menu "⋯" não ganhou nada nesta fatia (T, V, L e S são da fatia 7).
  - Com a seleção começando rente à borda de cima da área, o navegador rola a área durante o arrasto (comportamento do Chromium, não do app).

### Orchestrator — decisão — 20261128235900
- Fatia 6 aceita. Orquestrador repetiu `npx tsc --noEmit` (limpo) e `npx vitest run` (74 arquivos, 1801 testes passando, já com as telas da fatia 9).
- `readSelection` e `rangeForWords` com `words` como terceiro parâmetro: aceito (palavra pode ter espaço dentro, regra de 3.1).
- `z-index` 6 na barra de seleção: aceito. A regra de > 1000 vale para popovers que flutuam sobre o app; esta barra é cortada pela área da transcrição e nunca cobre o player, a faixa nem os painéis.
- Fatia 7 e etapa 39 disparadas em paralelo; as duas tocam em `Library.tsx` em pontos diferentes e releem o arquivo antes de editar.

### CodeAgent — implementação inicial (etapa 39, tela da fatia 8) — 20261129000300
- Summary: Linha do Library para o áudio. Em `no_captions`: `No captions for this video. Monet can transcribe the audio: about <N> min, about $<custo>.` (ou `less than $0.01`; sem preço, termina em `about <N> min.`) com `Transcribe audio` (`Waveform`, título com o custo ou `The cost depends on the transcription model (Settings › Mincer).`) e `Remove`; sem chave, `… To transcribe the audio, add your OpenRouter key in Settings.` com `Open Settings` (`openrouter`); sem modelo, `… To transcribe the audio, choose a transcription model in Settings › Mincer.` com `Open Settings` (`mincer`). A chave é conferida antes do modelo. Em `other_language`: o texto da fatia 3 e, quando há chave e modelo, o botão `Transcribe audio · about <N> min` (custo no título). `choose_language` não oferece o áudio. `Transcribe audio` chama `videoStudyRetry(id, { mode: 'audio', captionLang: null, punctuationModel: null, transcriptionModel: getTranscriptionModel() })` e `emitMincerChanged()`. Estados do áudio em `studyLineText`: `Downloading the audio · NN%`, `Preparing the audio…` (extracting/splitting), `Transcribing the audio · <i+1> of <total>` (a mesma conta do Mincer, `current` = pedaços prontos), com a barra que já existia (`total > 1`). Item em `error` com `request.mode === 'audio'`: `Try again` refaz o `videoStudyRetry` de áudio com o modelo atual, mais `Open Settings` (`mincer`, ou `openrouter` sem chave) e `Remove`. O `Try again` do registro que falhou passa o modelo atual quando o modo é áudio (sem isso o Rust recusaria por falta de modelo). Preço: o Library lê `mincerListTranscriptionModels()` uma vez, só quando alguma linha oferece o áudio e há chave; falhou, o custo fica desconhecido; o modelo é relido do Settings a cada render. `App` passa `missingApiKey={apiKeyChecked && !hasApiKey}` ao Library.
- Conferência: `npx tsc --noEmit` limpo; `npx vitest run src/lib/videoStudy.test.ts`: 41 testes passando (novos: textos do download, do preparo e dos pedaços, pelo evento e pela lista; `audioMinutes`, `audioCostText`, `audioCostTitle`, `audioOffer` com a precedência chave → modelo; o texto de `no_captions` nos cinco casos; a oferta não muda `other_language`; `videoStudyRetry` no modo áudio). A suíte inteira ficou com o agente da fatia 7.
- Files changed:
  - src/lib/videoStudy.ts
  - src/lib/videoStudy.test.ts
  - src/components/Library/Library.tsx (imports, prop `missingApiKey`, `VideoStudyRow`, leitura do catálogo, `audioSetup` repassado às linhas)
  - src/App.tsx (só `missingApiKey` no `<Library>`)
  - DOCS/reports/27-11-2026/planreport_20261127181255.md (status da etapa 39)
- Files created:
  - nenhum
- Files removed:
  - nenhum
- Left behind:
  - Nada visto na tela: o Library não tem teste de componente e não montei harness; a linha, os botões e o `Open Settings` ficam para o teste do Coordenador (e a prova paga 2, item (j) do roteiro).
  - Em `other_language` sem chave ou sem modelo o botão de áudio não aparece (o plano não diz; a linha continua oferecendo as legendas).
  - O `Try again` do registro que falhou, no modo áudio, transcreve de novo (é pago): os pedaços somem com a pasta do item quando o job termina.
  - O catálogo é lido uma vez por montagem do Library: um modelo escolhido depois, com o Library aberto, tem o preço achado só se já estava no catálogo lido (o modelo em si é relido a cada render, e o clique sempre usa o atual).

### Orchestrator — decisão — 20261129001000
- Etapa 39 aceita (`tsc` limpo; testes de `videoStudy.test.ts` passando; a suíte inteira será repetida quando a fatia 7 voltar).
- `other_language` sem chave ou sem modelo esconde o botão de áudio: aceito (a linha já oferece as legendas existentes).
- Título do botão com custo conhecido (`Costs about $0.12 with the transcription model chosen in Settings › Mincer.`): aceito.
- `Try again` depois de falha no registro, no modo áudio, transcreve de novo (pago): aceito por ora e vai como ponto de atenção para a revisão e para o Coordenador; não se guarda áudio (política do YouTube), então a única economia possível seria reaproveitar o arquivo `.video.json` se ele já tiver sido gravado antes da falha.

### CodeAgent — implementação inicial (fatia 7, etapas 29 a 35) — 20261129002736
- Summary: Recursos de língua dos livros no leitor de vídeo, com o Listen tocando o próprio player. Só frontend; nenhum Rust; reaproveitados os componentes e hooks do Library (nada duplicado).
  - Etapa 29: âncora `{ format: 'video', t, from, to }` em `VocabularyAnchor` e em `parseVocabularyAnchor` (números finitos, `to > from`); `videoSentenceAnchors(items, bookId)` em `vocabMatch.ts`; `retellRangeLabel` com o ramo `video` (`12:10` ou `12:10–17:30`, pelo `anchor.t`, com `page` de reserva); `useRetell` aceita `'video'`.
  - Etapa 30: `placeFloatingPanel(…, minTop?)` e `clampToViewport`/`applyMove`/`applyResize` com `minTop?` (o topo útil passa a ser `max(margin, minTop)`); `TranslatePopover` e `SavedWordPopover` com a prop `minTop?` (posição inicial, geometria gravada, gestos e o ajuste da janela). `sourceNoun?` em `VocabularyTab`, `SavedWordPopover` e `SendVocabularyModal`. O `VideoReader` mede `minTop` (base da faixa + 8; sem player, o topo da área da transcrição) depois de cada render com popover aberto, porque a linha de mensagem da faixa aparece junto com a pausa.
  - Etapa 31: com `toolsOn`, a barra de seleção ganha a linha do `LanguageBar` em cima (mesmo arranjo `Stacked`/`Row`/`Contents` do EPUB). `handleTranslate` da seleção, ou sem ela (tecla T) da frase que toca; pausa com `pause('translate')`, desliga o Follow, `Paused for the translation. Space resumes from the start of the sentence.` na linha de mensagem até o vídeo voltar a tocar. Um único `TranslatePopover` para os três usos (seleção, `savedItem` da aba, `standalone` do "Translate here"). Esc fecha o popover antes da seleção; clique fora fecha o da seleção. `onBookLanguageChange` no `VideoReader` (o Library repassa a `handleBookLanguageChange`); `onOpenSettings` abre `openrouter`.
  - Etapa 32: Listen da barra e L com seleção tocam `playRange(first, last)`; L sem seleção, `playRange(current, current)`; o Listen do popover toca as frases do contexto aberto (ou a do item). `playQueue(ranges)` no `useVideoPlayback`: as faixas em sequência com 0,7 s de silêncio entre elas; qualquer ação do usuário (pausa, clique numa frase, seek, anúncio) desfaz a fila. Nenhum uso de `useListenPlayer`, `MiniPlayer` ou voz sintetizada.
  - Etapa 33: `useBookVocabulary`, `useVocabularySend`, `useVocabularyMarks`, `useVocabularyRemoval` e `SendVocabularyModal` ligados como no EPUB. Rascunho do item com a âncora de vídeo; Add to vocabulary da barra, tecla V e do popover; toasts `Added to vocabulary · 00:16` / `Already in your vocabulary`. Aba **Vocabulary** na coluna da esquerda (abas `Contents`/`Vocabulary` viram botões e o trilho ganha o ícone `BookmarkSimple`, só com `toolsOn`). Abrir um item leva o vídeo à frase sem tocar, rola até ela e a faz piscar (classe temporária, por DOM). Marcas: palavras guardadas (deste vídeo e dos outros livros da língua) só dentro dos `<span data-s>` (o cabeçalho e os títulos de capítulo ficam de fora), mais as frases guardadas deste vídeo por `rangeForWords`. O clique simples numa marca é interceptado na captura (não chega à folha, então o vídeo não salta) e abre o `SavedWordPopover`, com Listen no player, Translate here, Add this sentence e Remove; sem `onFind`. `readRange` saiu de `readSelection` em `videoSelection.ts` (lê qualquer `Range`, usado pela marca clicada) e `sentenceOfWord` passou a ser exportada.
  - Etapa 34: Retell (`useRetell` com `format: 'video'`) no botão da aba; `onAskFeedback` do `ReaderNotesPanel` com `toolsOn` (liga o professor e manda o reconto ao chat por `pendingSend`); o `pageItems` do professor são os itens deste vídeo com `anchor.t` dentro do trecho visível.
  - Etapa 35: `Hide text` na barra do leitor (`EyeSlash`, `aria-pressed`, título do plano). Ligado: frases borradas e sem seleção, sem marcas, sem barra de seleção, sem popover da marca; `Reveal` (`Eye`) na faixa e a tecla S mostram a frase que toca (`data-revealed`); desligar limpa. Não é lembrado. A lista de atalhos do "⋯" ganhou S e, com `toolsOn`, T, V e L antes do Esc.
- Diferenças do plano (contratos):
  - `reflowHeight` (`translateWindow.ts`) também ganhou `minTop?`: sem ele, o popover que cresce depois de a tradução chegar podia subir acima da faixa.
  - `placeFloatingPanel` com `minTop`, quando o painel não cabe inteiro nem abaixo nem acima do trecho: em vez de encolher espremido entre a faixa e o trecho (no harness o rodapé `French → Portuguese` vazava para fora da caixa), ele fica rente à borda de baixo da janela, cobrindo o trecho, nunca acima de `minTop`. Sem `minTop` (PDF e EPUB) nada muda.
- Conferência:
  - `npx tsc --noEmit` sem erro. `npx vitest run`: 74 arquivos, 1840 testes passando (com os testes da etapa 39 gravados ao mesmo tempo por outro agente). Novos desta fatia: âncora de vídeo, `videoSentenceAnchors`, rótulos do Retell, topo limitado em `placeFloatingPanel` e na janela do Translate, `readRange`/`sentenceOfWord`, quatro de `playQueue` e, no `VideoReader.test.tsx`, linha de língua na barra (com e sem `toolsOn`), Translate da seleção (pausa, mensagem, Espaço recomeçando a frase, Esc), T e L sem seleção, Listen da barra, Add to vocabulary e V, aba Vocabulary (abrir item, Listen to list), sem aba e sem T/V/L na língua do usuário, Hide text/Reveal/S, Ask for feedback; a lista de atalhos e o pedido de comentário das notas foram atualizados.
  - Tela (harness no scratchpad, cópia do da fatia 6 com a tradução de mentira — nada vai à IA — e o banco de mentira; Edge sem janela por CDP, mouse e teclado de verdade, texto inventado): 37 conferências passando, nenhum erro no console. Translate da seleção pausa o player, o popover abre abaixo da faixa, arrastado para cima para na faixa, Esc fecha antes da seleção, Espaço volta ao começo da frase e a mensagem some; T traduz a frase que toca; Listen do popover, da barra (para no fim da frase) e da marca tocam no player; Add to vocabulary grava com âncora de vídeo e o toast com o tempo; 12 marcas pontilhadas; clique na marca abre "where you saved it" sem seek, abaixo da faixa; Translate here; aba Vocabulary com os itens, abrir item (seek sem play, a frase pisca), Listen to list (seek, play, pausa, seek, play, pausa no fim); Retell sem nota vinculada pede a nota e com nota grava `### Retell · 00:16 · …`; Hide text borra, S revela a frase que toca, selecionar não abre a barra, desligar limpa; janela de 900×640 com o popover abaixo da faixa e dentro da janela. Servidor e navegador encerrados.
- Files changed:
  - src/types/index.ts
  - src/lib/vocabulary.ts
  - src/lib/vocabulary.test.ts
  - src/lib/vocabMatch.ts
  - src/lib/vocabMatch.test.ts
  - src/lib/retell.ts
  - src/lib/retell.test.ts
  - src/hooks/useRetell.tsx
  - src/components/Reader/toolbarPlacement.ts
  - src/components/Reader/toolbarPlacement.test.ts
  - src/lib/translateWindow.ts
  - src/lib/translateWindow.test.ts
  - src/components/LanguageTools/TranslatePopover.tsx
  - src/components/LanguageTools/SavedWordPopover.tsx
  - src/components/LanguageTools/VocabularyTab.tsx
  - src/components/LanguageTools/SendVocabularyModal.tsx
  - src/lib/videoSelection.ts
  - src/lib/videoSelection.test.ts
  - src/components/VideoReader/useVideoPlayback.ts
  - src/components/VideoReader/useVideoPlayback.test.tsx
  - src/components/VideoReader/StudyStrip.tsx
  - src/components/VideoReader/VideoReader.tsx
  - src/components/VideoReader/VideoReader.module.css
  - src/components/VideoReader/VideoReader.test.tsx
  - src/components/Library/Library.tsx (só `onBookLanguageChange` no `<VideoReader>`)
  - DOCS/reports/27-11-2026/planreport_20261127181255.md (status das etapas 29 a 35)
- Files created:
  - nenhum
- Files removed:
  - nenhum
- Left behind:
  - Nada rodou no app nem com o player do YouTube de verdade: tradução real (chamada paga), o tempo do `seek` e da pausa no player real, as marcas e o desfoque no WebView2 e o Retell com o perfil real ficam para o teste do Coordenador.
  - O rótulo `Book language` do `TranslatePopover` e o `Saved in another book` do `SavedWordPopover` continuam com "book" no vídeo (fora do plano).
  - Retell usa os itens marcados ou os novos do vídeo inteiro, como no plano e nos livros; não se limita ao trecho visível.
  - `Hide text` vale com ou sem `toolsOn` (é estudo de escuta, não ferramenta de língua); a tecla T sem seleção traduz a frase que toca mesmo com o texto escondido.
  - Listen da barra limpa a seleção (como o Ask AI); Translate a mantém.
  - Apertar T enquanto o Follow ainda rola a área pode ancorar o popover no lugar de antes da rolagem (o popover fica certo em relação à faixa, só um pouco deslocado do trecho).
  - Com `minTop` o popover que não cabe de lado nenhum cobre o trecho que traduz (o texto está no próprio popover); se o Coordenador preferir, a alternativa é encolher, mas então o rodapé de línguas vaza da caixa em janelas baixas.

### Orchestrator — decisão — 20261129013000
- Fatia 7 aceita. Orquestrador repetiu `npx tsc --noEmit` (limpo) e `npx vitest run` (74 arquivos, 1840 testes passando, com a etapa 39). Parou o Edge sem janela e os shells que o harness da fatia 7 deixou abertos.
- `placeFloatingPanel` com `minTop` encostando no rodapé da janela em vez de encolher: aceito (só vale no vídeo; PDF e EPUB sem mudança). `reflowHeight` com `minTop`: aceito.
- Retell sobre o vídeo inteiro, Hide text independente das ferramentas de língua, Listen limpando a seleção e Translate mantendo: aceitos.
- `Book language` e `Saved in another book` no vídeo: corrigir para o substantivo da fonte no codeAgent final, depois da revisão.
- Próximo: fatia 10 (specs e roteiro de teste do Coordenador) e conferência das fatias 6–9 no build de prova.

### CodeAgent — implementação inicial (fatia 10, etapas 44 a 46) — 20261129003814
- Summary: só documentação; nenhum código alterado. Spec nova `DOCS/specs/youtubevideo.md` (o que o código faz de fato, com as diferenças do plano e as decisões do Orquestrador; textos de UI conferidos no código), entrada no `DOCS/docs.menu.md` (linha nova da spec, linha do estudo marcada como implementada, linhas do Mincer e do estudo de línguas completadas). `DOCS/specs/mincer.md`: kind `youtube_study` (fila, fora do histórico, coluna `study`, toast), transcrição com tempo só no caminho de estudo, "Study in Library" na aba YouTube e no item pronto, `pricePerSecond` no catálogo, bloco do `yt-dlp` no Settings, ordem de resolução e atualizador na seção dos sidecars; o atualizador saiu do "fora de escopo" e as legendas antes do áudio ficaram para o resumo. `DOCS/specs/languagestudy.md`: seção 19 nova (terceiro leitor, `minTop`, âncora de vídeo, `sourceNoun`, `labels` do contexto, Listen no player, Retell, atalhos, chaves). `DOCS/backlog.md`: "Update yt-dlp" tirado da fase 2 do Mincer (legendas antes do áudio mantidas para o resumo), nota no item do MSIX e um item novo com A2, A6, A7, A8 e os pontos de "Left behind" que pedem decisão. Etapas 44 a 46 marcadas no plano. Roteiro de teste do Coordenador abaixo.
- Files changed:
  - DOCS/docs.menu.md
  - DOCS/specs/mincer.md
  - DOCS/specs/languagestudy.md
  - DOCS/backlog.md
  - DOCS/reports/27-11-2026/planreport_20261127181255.md (status das etapas 44 a 46)
  - DOCS/reports/27-11-2026/executionreport_20261127175730.md (esta sessão)
- Files created:
  - DOCS/specs/youtubevideo.md
- Files removed:
  - nenhum
- Left behind: o roteiro não foi rodado (é do Coordenador). A spec registra como pendentes os textos "Book language" e "Saved in another book" no vídeo, que o Orquestrador mandou corrigir no codeAgent final; quando forem corrigidos, tirar a linha de `youtubevideo.md` §17 e de `languagestudy.md` §19. `DOCS/specs/systemSpecification.md` não foi revisto além da linha da S0.

#### Roteiro de teste do Coordenador

**Como rodar.** App de desenvolvimento: `npm run tauri:dev` (banco `com.monet.app.dev`, separado do de produção). O modo de desenvolvimento **não aplica o CSP**: o player se confere aqui, mas a prova de que ele carrega com o CSP de produção é o passo 15 (build instalado). Os passos marcados **[PAGO]** fazem chamadas ao OpenRouter com a sua chave; os outros não gastam nada. Tudo o que é escolhido abaixo (vídeos, línguas) é escolha sua na hora; os exemplos são inventados.

**Antes de começar.**
- Settings › OpenRouter: chave presente. Settings › Language: "Your language" e o "Translation model" (é o modelo do passe de pontuação e da tradução; padrão `openai/gpt-4.1-mini`). Settings › Mincer: um modelo de transcrição escolhido (passo 11).
- Separe links destes tipos (de preferência curtos, salvo onde indicado):
  - **V1** com legenda do autor na língua que você estuda, de preferência com capítulos;
  - **V2a, V2b, V2c** três vídeos só com legenda automática, sem pontuação (o caso comum; a prova paga 1);
  - **V3** com legenda do autor só em outra língua (ex.: fala em francês, legenda só em inglês);
  - **V4** sem legenda nenhuma, de 2 a 5 minutos (a prova paga 2);
  - **V5** com dublagem automática (mais de uma faixa de áudio);
  - **V6** uma transmissão ao vivo;
  - **V7** um vídeo cujo dono proíbe tocar em outros sites (embed bloqueado), se achar;
  - **V8** um vídeo de cerca de duas horas;
  - um link de playlist pura, um link de vídeo dentro de playlist, um link de Short e um link com tempo inicial (ex.: `…&t=1m30s`).
- Tenha um PDF e um EPUB já no Library para o passo 16.

**1. Entrada pelo Library: links que não entram** (sem custo)
1. Library › `Add video`. Esperado: painel abre abaixo do cabeçalho, sem modal, foco no campo "Paste a YouTube link", com o texto de ajuda sobre dados ao YouTube.
2. Cole um texto qualquer e Enter → "That doesn't look like a YouTube video link."
3. Playlist pura → "That's a playlist link. Paste the link of one video."
4. Short (`/shorts/…`) → "Shorts can't be added."
5. Esc fecha o painel; `Add video` de novo o reabre vazio.

**2. Entrada pelo Library: links que entram** (sem custo; o V2 é o passo 3)
1. **V1** + Enter. Esperado: o painel fecha; a linha nasce na hora no topo da tabela, com o selo `video`, "Getting video details…" → título e canal aparecem → "Getting captions…" → pronto em poucos segundos. Ao ficar pronto: toast "Ready to study: <título> · Open" e a faixa "Added <título>. Language detected: <língua>." com `Open` e `Change`. Nada abre sozinho. Na tabela: Length "N min", Progress "—".
2. Enquanto uma linha prepara, clique nela: não abre nada (D12). Teste `Cancel` numa segunda linha em preparo: a linha some.
3. Cole **V1** de novo → "Already in your Library: <título>." com `Open` (abre o vídeo). Cole um vídeo ainda em preparo → "This video is already being added."
4. **Link com tempo inicial** (`t=1m30s`): ao abrir, o vídeo está parado perto de 01:30.
5. **Vídeo dentro de playlist**: entra só o vídeo, e a faixa diz "Only this video was added, not the playlist."
6. **V3** (autor só em outra língua). Esperado: a linha para com "Captions only in English. The video is in French." (a segunda frase só se o app souber a língua falada), com `Use English captions`, `Transcribe audio · about N min` e `Remove`. Clique `Use English captions`: volta a preparar e fica pronto com a legenda escolhida. (Não clique `Transcribe audio` aqui: é pago, fica para o passo 11.)
7. **V4** (sem legenda). Esperado: "No captions for this video. Monet can transcribe the audio: about N min, about $X." (ou "less than $0.01"; sem preço conhecido, só os minutos), com `Transcribe audio` e `Remove`. Passe o mouse no botão: a dica traz o custo ou "The cost depends on the transcription model (Settings › Mincer).". Sem modelo de transcrição, a linha pede para escolher um, com `Open Settings`. Deixe a linha para o passo 11.
8. **V6** (ao vivo). Esperado: a linha entra e termina com "Live streams can't be added. Try again when the stream has ended and been saved." e `Remove`.
9. **V5** (dublagem automática): ver o passo 13.
10. **Toast nativo**: adicione um vídeo e troque para outro app antes de ficar pronto. Esperado: toast do Windows "Ready to study: <título>" / "Open it in the Library." (com a janela do Monet em foco, só o toast do app).
11. **App fechado com item na fila**: adicione um vídeo longo (o V8 serve) e feche o app pela bandeja › Quit enquanto prepara; reabra. Esperado: a linha volta à fila sozinha e termina. Repita matando o processo (Gerenciador de Tarefas) no meio: a linha fica "Monet was closed while this video was being prepared." com `Resume`, que termina o preparo.
12. **Erro**: um link com um id de 11 caracteres inventado. Esperado: linha de erro legível ("Could not read the video: …", detalhe na dica) com `Try again` e `Remove`.
13. Mincer: o item de estudo **não** aparece no histórico do Mincer nem acende o ponto de itens novos; o spinner do Mincer na Toolbar gira enquanto o vídeo prepara.

**3. [PAGO] Prova paga 1 — passe de pontuação** (decisão D5; risco R2 e ponto A11 do plano)
1. Adicione **V2a**, **V2b** e **V2c**, um de cada vez. Esperado na linha: "Adding punctuation…" com uma barra que anda por janela (cerca de 1.200 palavras por janela; umas dez janelas por hora e meia de vídeo).
2. Anote para cada um: duração do vídeo, tempo até ficar pronto, custo no painel de atividade do OpenRouter.
3. Abra cada um. Esperado no cabeçalho da folha, na linha de origem: "YouTube automatic captions · punctuation added by AI." e frases com pontuação e maiúsculas. Confira umas cinco frases contra a legenda do próprio YouTube (CC no player): **nenhuma palavra trocada, sumida ou inventada**; só pontuação e maiúsculas mudam.
4. Se o passe falhar num deles, a faixa diz "These captions have no punctuation, … The punctuation added by AI was discarded: <motivo>" e o texto vem cortado por pausas. Anote o motivo (ex.: "The model changed too many words.") e o tipo de vídeo: é o dado para ajustar o limiar de 90% ou o tamanho da janela.
5. (Opcional, sem custo) o caminho sem pontuação já foi provado sem chave no build de prova: faixa âmbar com `Open Settings` e a origem "YouTube automatic captions, without punctuation.".

**4. Leitor e player** (sem custo; use o V1)
1. `Open`. Esperado: barra com `Library`, selo, título, tamanho do texto, `Hide text`, `Open on YouTube`, `Chat`, `Notes`; player em cima, parado, sem tocar sozinho; faixa de controles; divisória; transcrição em folha branca com o tempo de cada parágrafo na margem e os títulos dos capítulos.
2. Play. Esperado: a frase que toca fica marcada e o parágrafo ganha a marca na margem; a legenda do próprio YouTube some logo que o vídeo começa (o botão CC do player continua valendo).
3. Clique numa frase adiante: o vídeo salta e toca dali. Duplo clique numa palavra: seleciona e **não** salta. Clique no tempo de um parágrafo ("Play from …"): salta e toca.
4. Follow: role a transcrição com a roda. Esperado: o Follow desliga e aparece o botão "Follow · mm:ss" com a seta para o lado da frase; F ou o botão religam e rolam até a frase. Selecionar texto também desliga.
5. Contents (painel da esquerda): uma entrada leva o vídeo à frase **sem tocar**.
6. Divisória: arraste (o vídeo cresce e encolhe, nunca abaixo de 200 px nem deixando a transcrição com menos de 160 px); duplo clique volta ao padrão; "⋯" › `Reset video size` também.
7. Tamanho do texto (− e +); `Open on YouTube` (barra e menu "⋯") abre o navegador no tempo atual.
8. **Tela cheia** pelo botão do player: entra e sai; depois de sair, Espaço e as setas voltam a agir no leitor.
9. **Teclado depois de clicar no player**: clique no vídeo (pausa ou toca) e aperte →. Esperado: a tecla chega ao app (a frase avança).
10. **Posição guardada**: toque até um ponto, volte ao Library (a linha mostra "m:ss of m:ss"), reabra (parado perto do ponto). Repita trocando de modo (Ctrl+1) com o vídeo tocando: o som para e a posição fica.
11. **Modal**: com o vídeo tocando, abra algo com modal (o Settings, por exemplo). Esperado: o vídeo pausa.
12. **Sem internet**: desligue a rede e abra um vídeo. Esperado: faixa "You're offline. The transcript works here; the video needs internet." com `Try again`; a transcrição funciona. Religue a rede e `Try again`.
13. **Anúncio antes do vídeo** (se aparecer um): esperado na linha de mensagem "Ad playing. The transcript waits for the video.", a marca parada e os controles de estudo desligados; ao fim do anúncio, a marca acompanha o vídeo. Observe também se a legenda do YouTube volta depois do anúncio (o pedido de desligá-la sai quando o player passa a "tocando", e durante o anúncio ele já está assim).
14. **Embed bloqueado** (V7, se achou): na entrada, a faixa diz "Transcript only: its owner doesn't allow playing it in other apps."; na página, o lugar do vídeo é a faixa "This video can't play here. …" com `Open on YouTube` e `Try again`; a transcrição funciona inteira.

**5. Controles de estudo** (sem custo; faça com o V1, legenda do autor, e com um V2, legenda automática)
1. Pause at end (botão ou P): o vídeo para sozinho no fim de cada frase; Espaço segue para a próxima e para no fim dela.
2. Loop (botão ou Shift+R): a frase repete com uma pausa curta entre as voltas; desligar volta ao normal. Pause at end e Loop não ficam ligados juntos.
3. ← e → (e os botões): frase anterior e seguinte, sem parar de tocar; religam o Follow.
4. R (repetir): tocando, volta ao começo da frase e segue; parado, toca a frase uma vez e para.
5. Velocidade: menu com 0.5×, 0.75×, 1×, 1.25× e a nota do YouTube; `<` e `>` mudam um degrau.
6. Menu "⋯": linha de origem com a data, "Watching here sends basic data to YouTube.", `Open on YouTube at mm:ss`, `Reset video size`, `Keyboard shortcuts` (lista com `Back to options`). Os menus abrem para baixo, sobre a transcrição, sem cobrir o player; Esc e clique fora fecham.
7. Compare V1 e V2: com a legenda do autor (tempo por bloco) o fim da frase é menos exato. Anote se o Pause at end corta palavras ou deixa sobrar o começo da frase seguinte.

**6. Janela mínima** (sem custo)
1. Janela de 960×600, vídeo aberto, Chat aberto. Esperado: a coluna do meio não fica abaixo de 400 px; abrir o painel da esquerda fecha o Chat com o toast "Chat closed to keep room for the video" (e o contrário recolhe a esquerda); a faixa mostra `Pause at end` e `Loop` só com ícone e o relógio só com a posição.
2. Com a janela baixa, abra o Translate (passo 8, pago) ou a palavra marcada: o popover fica abaixo da faixa de controles e, sem espaço, cobre o trecho; confira que o rodapé de línguas fica dentro da caixa.

**7. Chat, Notes, seleção e citação com tempo**
1. Selecione uma frase. Esperado: barra `Copy` · `Add to note` · `Ask AI`, sem cores de grifo, dentro da área da transcrição (nunca sobre a faixa nem sobre o vídeo); com as ferramentas de língua, a linha Translate · Listen · Add to vocabulary em cima.
2. `Copy` (sem custo).
3. `Add to note` (sem custo): a citação na nota termina em "— *Título*, mm:ss", com o tempo do início da frase.
4. **[PAGO]** `Ask AI`: a citação vai ao campo do chat com o tempo; o chip "AI sees: mm:ss–mm:ss" acompanha o trecho na tela (muda uns 300 ms depois de parar de rolar). Faça uma pergunta: a resposta fala do trecho visível. Texto do chat vazio: "Ask about this video. The AI sees the part of the transcript on your screen."
5. **[PAGO]** Professor de língua ligado num vídeo de outra língua: o chip mostra o professor e as palavras guardadas do trecho; a resposta vem na sua língua.
6. Notes: a coluna é a "Video notes"; a nota vinculada ao vídeo recebe as citações.

**8. Recursos de língua** (num vídeo de outra língua, com as ferramentas ligadas)
1. **[PAGO]** Translate da seleção: o vídeo pausa, o Follow desliga e a linha de mensagem diz "Paused for the translation. Space resumes from the start of the sentence."; o popover abre abaixo da faixa (arraste para cima: ele para na faixa). Esc fecha o popover antes da seleção. Espaço retoma do começo da frase.
2. **[PAGO]** T sem seleção, com o vídeo tocando: traduz a frase que toca.
3. Listen (sem custo, é o áudio do vídeo): o da barra e L com seleção tocam o trecho no player e param no fim; L sem seleção repete a frase atual uma vez; o Listen do popover toca a frase. Não há voz sintetizada.
4. Add to vocabulary (barra e V, sem custo; do popover, com o sentido): toast "Added to vocabulary · mm:ss"; repetir dá "Already in your vocabulary".
5. Aba Vocabulary: abrir um item leva o vídeo à frase sem tocar, rola e a frase pisca; o Listen do item e "Listen to list" tocam no player (com uma pausa curta entre os itens).
6. Marcas: as palavras guardadas aparecem com sublinhado pontilhado no texto (também as guardadas em livros da mesma língua). Clique numa marca: abre "where you saved it" sem saltar o vídeo; Listen, Translate here (**[PAGO]**), Add this sentence e Remove.
7. Retell (sem custo): o bloco "### Retell · mm:ss · <data>" (ou "mm:ss–mm:ss") entra na nota do vídeo. **[PAGO]** "Ask for feedback" na aba Notes manda o reconto ao chat.
8. Hide text: frases borradas, sem seleção nem marcas; `Reveal` e S mostram a frase que toca; desligar limpa. O vídeo e a faixa não mudam.
9. Envio do vocabulário ao caderno (sem custo): como nos livros, com a posição em tempo.

**9. Mincer gravando** (sem custo; descarte a gravação no fim)
1. Mincer › Record › Start. Volte ao vídeo e aperte Play. Esperado: não toca, e a linha de mensagem diz "Mincer is recording system audio. The video's sound would end up in the recording." com `Play anyway` e `Cancel`.
2. `Play anyway`: toca, e vale até a gravação acabar. Play pelo botão do próprio YouTube com a gravação em curso: o aviso aparece sem botões e sem pausar.
3. Mincer › Discard.

**10. Settings › Mincer › YouTube downloader (yt-dlp)** (sem custo; o download só acontece pelo seu clique)
1. Abra a seção. Esperado: "Version <AAAA.MM.DD> · bundled with Monet".
2. Com um item do Mincer em andamento, `Update yt-dlp` → "Wait for the current Mincer item to finish, then update."
3. Sem nada em andamento, `Update yt-dlp`: "Downloading…" (cerca de 24 MB do release oficial no GitHub), depois "Updated to version …", e a linha passa a "· updated". Adicione um vídeo novo: ele prepara normalmente com a versão nova. Um Summarize do YouTube no Mincer também usa essa versão (pago; opcional).
4. `Use the bundled version` → "Using the bundled version (…)." e a linha volta a "bundled with Monet".
5. O binário de `src-tauri/binaries/` não muda (a cópia fica em `sidecars/` na pasta de dados do app dev).

**11. [PAGO] Prova paga 2 — transcrição do áudio com tempo** (dúvida D5; R3.1 e R3.2)
1. Na linha do **V4**, `Transcribe audio`. Esperado: "Downloading the audio · NN%" → "Preparing the audio…" → "Transcribing the audio · 1 of N" → pronto. Anote tempo e custo (compare com a estimativa da linha).
2. Abra: a origem diz "Transcribed from the audio by <modelo>."; a frase marcada acompanha a fala; Pause at end para no fim da frase. Anote se as palavras vieram com pontuação e se o tempo é por palavra (fino) ou por trecho (mais solto).
3. Repita com outro vídeo sem legenda e **outro modelo** de transcrição, de preferência um que não devolva tempo (troque em Settings › Mincer). Esperado: a linha falha com "This transcription model didn't return timestamps, so the text can't follow the video. Choose another model in Settings › Mincer, then try again." (ou "The transcription model rejected the request for timestamps. …"), com `Try again`, `Open Settings` e `Remove`. O item **nunca** fica pronto com texto sem tempo.
4. Troque para o modelo que funcionou e `Try again`: usa o modelo atual e termina. **Também é pago.**
5. Anote os dois modelos e o resultado: é o dado da dúvida D5 (formato de `words` e `segments` na resposta).

**12. Mincer: "Study in Library"** (sem custo)
1. Mincer › New › YouTube › `Study in Library`. Esperado: sem opções de resumo nem modelos; a ajuda "Adds the video to the Library with its transcript, synced to the video. Nothing is summarized."; `Add to Library` com um vídeo novo → "Added to the Library. It will be ready there in a moment." com `Open Library` (abre o Library com a linha em preparo). O histórico do Mincer não ganha item.
2. O mesmo vídeo de novo → "Already in your Library: …" com `Open`. Link de vídeo em playlist → a frase da playlist junto.
3. Num item de YouTube **já pronto** do histórico (use um que já exista; criar um novo é pago: transcrição e resumo), o botão `Study in Library` na barra de ações → o mesmo aviso abaixo das ações. O vídeo entra pela legenda, não pelo texto do Mincer.

**13. Dublagem automática** (sem custo; V5)
1. Adicione o **V5**. Esperado: ou a linha acerta a língua original sozinha (pronto, com "This video has more than one audio track." na faixa de aviso), ou para em "This video has audio in more than one language. Choose the one you want to study." com um botão por língua.
2. Abra: o cabeçalho da folha mostra "This video has more than one audio track. If the sound is in another language, choose the original track in the player's settings."
3. Toque: anote **qual faixa de áudio o player toca** (a original ou a dublada na sua língua) e se o texto bate com o som. Se tocar a dublada, troque no menu do player e confira de novo.

**14. Vídeo de duas horas** (V8; o preparo é **[PAGO]** se a legenda for automática sem pontuação)
1. Anote o tempo de preparo.
2. Abra e confira a fluidez: rolar a transcrição, a marca andando, selecionar, abrir o Translate, as marcas de vocabulário, o Contents. Se algo travar, anote onde (é o dado para a renderização por janela, A7, no backlog).

**15. Build instalado** (sem custo; riscos R1 e R4)
1. Instale um build de produção (instalador) e abra um vídeo. Esperado: o player carrega com o CSP de produção (sem o erro 153), toca e salta; o teclado volta ao app depois de clicar no player.
2. Confira que o app funciona como antes fora do vídeo: Chat, notas, Settings, Library, Mincer (os comandos do app passaram pela lista do controle de acesso da S0; um comando fora da lista seria recusado).

**16. PDF e EPUB sem mudança** (sem custo, salvo Translate e voz)
1. Abra um PDF e um EPUB: leitura, grifos, busca, barra de seleção com as cores, Translate (**[PAGO]**), Listen com voz (**[PAGO]**), vocabulário e marcas como antes.
2. Na tabela: Length "212 p." no PDF e "—" no EPUB, Progress em %. Apagar um livro mostra a confirmação de livro ("Delete book"); apagar um vídeo, a de vídeo ("Delete video", que apaga a transcrição e o vocabulário dele e mantém as citações nas notas).

**Pontos de atenção registrados** (o que já se sabe e vale observar)
- **`Try again` depois de falha no registro, no modo áudio, transcreve de novo (pago):** se a linha de um vídeo transcrito do áudio disser "Couldn't read the transcript file.", o `Try again` baixa e transcreve outra vez. Prefira avisar antes de clicar.
- **Anúncio antes do vídeo:** a detecção é uma hipótese (a duração informada muda). Observe se a marca anda durante o anúncio (falso negativo) ou fica parada num vídeo sem anúncio (falso positivo), e se a legenda do YouTube volta depois do anúncio.
- **Vídeo com embed bloqueado:** só o texto; o player não é montado até o `Try again`.
- **Janela baixa com popover:** o popover nunca sobe acima da faixa e pode cobrir o trecho que traduz (o texto está no próprio popover). Diga se preferir que ele encolha.
- **Vídeo dublado:** o player pode tocar a dublagem na sua língua; o texto é o da faixa original. "Transcribe audio" não é oferecido em "choose language" (baixaria a dublagem).
- **Legenda do autor:** o tempo é por bloco, então Pause at end e Loop são menos exatos que na automática.
- **Queda de rede no meio do vídeo** aparece como "Waiting for the video… The connection is slow; the transcript waits with it." (a rede só é conferida ao abrir e no `Try again`).
- **Cópia atualizada do `yt-dlp`** continua valendo depois de atualizar o app, até `Use the bundled version`.
- **Pontuar de novo** um vídeo que entrou sem pontuação: só removendo e adicionando de novo.
- A lista de atalhos geral (`?`) não tem o grupo do vídeo; a do vídeo está no menu "⋯" › `Keyboard shortcuts`.

**O que devolver.** Por passo: passou, ou o que viu (com print quando for tela). Dos passos pagos: o tipo e a duração do vídeo (sem o link no repositório), o tempo, o custo e o resultado da conferência das palavras (passo 3) e do tempo (passo 11).

### Orchestrator — decisão — 20261129020000
- Fatia 10 aceita. Data "de 2026-11-27 a 2026-11-29" no índice: aceita. Item novo do backlog: fica como está; a revisão poda o que for dela.
- Regra do comando Tauri novo (`generate_handler!` + `app-commands.toml`) acrescentada por mim em "Regras para todos os agentes" do `docs.menu.md`.
- Passo 15 (build instalado): o CSP de produção já foi exercido nos builds de prova (o app de prova usa um CSP idêntico, caractere a caractere, ao do `tauri.conf.json` da branch; o `tauri:dev` não o aplica); o passo fica só para o instalador e é opcional nesta rodada.
- Conferência das fatias 6, 7 e 9 no app de prova registrada no Proof Report, com dois achados: um erro do player do YouTube logo depois do Replay, uma única vez, não reproduzido (vale mostrar o código do erro na faixa), e o cabeçalho do Chat apertado sem chave.
- Para o codeAgent final, depois do teste do Coordenador e da revisão: "Book language" e "Saved in another book" no vídeo; código do erro do player num atributo da faixa; cabeçalho do Chat sem chave.
- Tudo implementado (etapas 1–46). Entregue ao Coordenador para o teste com o roteiro acima. Sem commit.

### CodeReviewAgent — 20261129010132
- Summary: tsc limpo, vitest 1840/1840, cargo test 196 passando. Segurança do player (origem exata), ACL, CSP e atualizador do yt-dlp corretos; PDF, EPUB e Mincer de antes sem regressão. Três ajustes importantes: áudio do YouTube fica no disco quando o modo áudio falha, é cancelado ou interrompido (jobs.rs:108-127); vídeo segue tocando com a janela na bandeja ou minimizada (sem pausa por visibilitychange); linha já terminada (live, no_captions, error…) bloqueia readicionar o vídeo com "already being added" (videoStudy.ts:103). Mais 11 nits.
- Verdict: APROVADO COM RESSALVAS
- Output: DOCS/reports/29-11-2026/reviewreport_20261129010132.md

### CodeAgent — ajuste final — 20261129012403
- Summary: passada única depois do review.
  - **Achado 1 (áudio no disco):** num fim sem sucesso de um `youtube_study` (erro ou Cancel), `run_and_finish` chama `study::discard_item_audio` antes de soltar o job: a pasta fica só com os `chunk_NNN.words.json` (sai todo o resto: `yt_audio.*`, `.part`, `audio*.mp3`, `chunk_*.mp3`, `chunks.done`, legenda baixada), com até três tentativas de 300 ms (o processo morto pelo Cancel pode segurar um arquivo); pasta vazia também sai. No boot (`on_startup`, antes de qualquer item rodar) o mesmo vale para todo item de estudo: cobre o `interrupted` do crash e o que voltou à fila no Quit. O corte de `transcribe.rs` (`remove_chunk_files`) não apaga mais os `.words.json`, então a retomada baixa de novo, corta nos mesmos pedaços de 20 min e reaproveita os pedaços já transcritos (pagos). Os outros kinds do Mincer não mudam.
  - **Achado 2 (vídeo tocando escondido):** `visibilitychange` com `document.hidden` pausa o vídeo e grava a posição; ao voltar, fica parado.
  - **Achado 3 (readicionar):** só `queued`/`running` dão "This video is already being added."; uma linha terminada do mesmo vídeo (`live`, `no_captions`, `other_language`, `choose_language`, `error`, `interrupted`, modo legenda) é removida e o item novo entra; a do modo áudio e a pronta à espera do registro ficam, com "This video is already in the Library list. Choose what to do on its row." (o `Try again` delas reaproveita os pedaços pagos).
  - **Previstos:** "Video language" no rodapé do Translate (`sourceNoun` no `TranslatePopover`); na palavra marcada, o item de outra fonte leva o substantivo da fonte dele ("Saved in another video" / "Saved in a book"; num livro, "Saved in another book" / "Saved in a video"); `data-video-error-code` na faixa de indisponível (código do `onError`, ou `timeout`); cabeçalho do Chat sem chave: o aviso "No API key · Settings" não quebra o texto e desce para uma linha própria à direita só quando há o aviso (`:has(> [role='status'])`), sem mudar o cabeçalho com chave (livros incluídos).
  - **Pedido extra do Coordenador (system prompt do chat do vídeo):** `ChatFolderScope.format?: 'video'`; o `ReaderChatPanel` passa o escopo com `format: 'video'` quando `book.format === 'video'` (livros sem a chave, chamada idêntica); a pasta nova sai de `newLibraryFolder` (`useChat.ts`) com o prompt de estudo de vídeo em `replace`, gravado só na criação, como o de livros. Pastas já criadas guardam o prompt antigo (sem migração).
  - **Nits feitos:** 5 (troca de língua: o Translate segue aberto com o trecho levado às frases novas pelas palavras; seleção e palavra marcada fecham; no hook, a frase pendente segue o tempo, as faixas pedidas caem e o fim tratado zera); 6 (`Try again` de um `done` sem desfecho usa `video_study_retry`); 7 (posição inicial limitada à duração); 10 (faixas oferecidas filtradas por `valid_track_key`; sem nenhuma, `no_captions`); 11 (soma e produto saturados em `captions.rs` e `join_chunks`; `block_words` em u128); 12 (`*`, `_` e `` ` `` saem da resposta do modelo antes de conferir); bug extra do `mincer_delete` (id sem linha no banco não toca no disco).
  - **Provas:** `npx tsc --noEmit` limpo; `npx vitest run` 75 arquivos / 1852 testes (antes 74 / 1840: novos em `videoStudy.test.ts`, `useVideoPlayback.test.tsx`, `VideoReader.test.tsx`, `SavedWordPopover.test.tsx`, `TranslatePopover.test.tsx` e o arquivo novo `useChat.libraryFolder.test.ts`); `cargo test` numa cópia de `src-tauri` no scratchpad com `CARGO_TARGET_DIR` no scratchpad: 201 passando + 3 ignorados, sem warning (novos: limpeza da pasta, faixas oferecidas, tempos absurdos na legenda e na junção dos pedaços, ênfase de Markdown); os cinco `.rs` gravados no repo uma vez, idênticos aos testados. Nada rodou no app nem na rede.
- Files changed:
  - src-tauri/src/mincer/jobs.rs
  - src-tauri/src/mincer/study.rs
  - src-tauri/src/mincer/transcribe.rs
  - src-tauri/src/mincer/captions.rs
  - src-tauri/src/mincer/punctuate.rs
  - src/lib/videoStudy.ts
  - src/lib/videoStudy.test.ts
  - src/components/Library/Library.tsx
  - src/components/VideoReader/useVideoPlayback.ts
  - src/components/VideoReader/useVideoPlayback.test.tsx
  - src/components/VideoReader/VideoReader.tsx
  - src/components/VideoReader/VideoReader.test.tsx
  - src/components/VideoReader/VideoPane.tsx
  - src/components/LanguageTools/TranslatePopover.tsx
  - src/components/LanguageTools/TranslatePopover.test.tsx
  - src/components/LanguageTools/SavedWordPopover.tsx
  - src/components/LanguageTools/SavedWordPopover.test.tsx
  - src/components/Reader/ReaderChatPanel.tsx
  - src/components/Reader/ReaderChatPanel.module.css
  - src/hooks/useChat.ts
  - DOCS/specs/youtubevideo.md
  - DOCS/specs/languagestudy.md
  - DOCS/specs/mincer.md
  - DOCS/backlog.md
  - DOCS/reports/27-11-2026/executionreport_20261127175730.md (ponto de atenção do "book" removido; esta sessão)
- Files created:
  - src/hooks/useChat.libraryFolder.test.ts
- Files removed:
  - nenhum
- Left behind (no backlog, com o motivo): nit 4 (player sob o Chat na janela mínima: a correção limpa é limitar a largura do Chat no vídeo, e `overflow: hidden` cortaria o player; não medido); nits 8 e 9 (corridas do atualizador e versão com revisão: falham fechado, só erro espúrio, sem rede para conferir releases); nit 13 (blur por frase: medir no vídeo de duas horas antes); nit 14 (conferências no build de prova); nota Paper como destino das citações do vídeo (mexe na semântica do vínculo nota→livro em `paperPdf.ts` e `PaperLibraryBar.tsx`, além do custo baixo pedido). Não conferido na tela: a pausa ao esconder/minimizar no WebView2 (depende de o WebView2 marcar `document.hidden`) e o cabeçalho do Chat sem chave.

### Orchestrator — encerramento — 20261129023000
- Revisão feita a pedido do Coordenador antes do teste dele (veredicto: aprovado com ressalvas, 3 achados importantes). Passada final única feita: os 3 importantes corrigidos (áudio do YouTube apagado em falha, cancelamento e no boot, guardando só os `.words.json`; pausa com a janela escondida ou minimizada; readicionar o link só bloqueado por item em preparo), os itens previstos (textos "book" no vídeo, `data-video-error-code`, cabeçalho do Chat sem chave), os nits 5, 6, 7, 10, 11 e 12, a validação no `mincer_delete` e, a pedido do Coordenador, o system prompt próprio do chat do vídeo (`buildVideoSystemPrompt`, gravado só ao criar a pasta; pastas existentes ficam com o antigo).
- Orquestrador repetiu: `npx tsc --noEmit` limpo; `npx vitest run` com 75 arquivos e 1852 testes passando; `cargo test` com 201 passando e 3 ignorados.
- Ficou para trás: nits 4, 8, 9, 13 e 14 e a nota Paper como destino das citações do vídeo (no backlog, com o motivo); grifos no vídeo (decisão do estudo, próxima fatia); teste do Coordenador com o roteiro da fatia 10, incluindo os passos pagos e as conferências na tela que nenhum agente fez (pausa ao esconder no WebView2, cabeçalho do Chat sem chave, linha "Transcribe audio").
- Sem commit.
