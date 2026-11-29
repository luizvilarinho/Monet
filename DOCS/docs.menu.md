# DOCS Menu

Ponto de entrada para a documentação do projeto. Leia este arquivo primeiro para saber onde encontrar cada recurso.

---

## Regras para todos os agentes

- **Nunca rode `git clean -x`** (nem `-X`, `-fdx` ou variações que apaguem arquivos ignorados). Há arquivos necessários fora do git, como os sidecars do Mincer em `src-tauri/binaries/` (ffmpeg e yt-dlp, ver `DOCS/specs/mincer.md`), que seriam perdidos.
- **Comando Tauri novo entra em dois lugares:** no `generate_handler!` de `src-tauri/src/lib.rs` e em `src-tauri/permissions/app-commands.toml`. Sem a segunda, o app recusa o comando ("not allowed"); o teste `app_commands_match_acl_permission` confere as duas listas (ver `DOCS/specs/youtubevideo.md` §14).

---

## Papéis

| Papel            | Tipo   | Responsabilidade                                                                                                           |
| ---------------- | ------ | -------------------------------------------------------------------------------------------------------------------------- |
| **Coordenador**  | Humano | Faz o pedido via user prompt, aprova o Task Report e dá instruções ao Orquestrador                                         |
| **Orquestrador** | IA     | Interpreta a tarefa, decide o pipeline, spawna os agentes e coordena o fluxo até a entrega                                 |
| **Agentes**      | IA     | Executam tarefas específicas delegadas pelo Orquestrador (`explorerAgent`, `plannerAgent`, `codeAgent`, `codereviewAgent`) |

---

## Agentes

| Arquivo                            | Quando usar                                                                                                |
| ---------------------------------- | ---------------------------------------------------------------------------------------------------------- |
| `DOCS/agents/orchestratorAgent.md` | Definição de papel, regras e fluxo do agente orquestrador. Leia ao inicializar o orquestrador.             |
| `DOCS/agents/codeAgent.md`         | Comportamento e restrições do agente de código. Passe ao subagente quando a tarefa for implementar código. |
| `DOCS/agents/plannerAgent.md`      | Comportamento do agente planejador. Passe ao subagente quando a tarefa exigir decomposição em etapas.      |
| `DOCS/agents/explorerAgent.md`     | Comportamento do agente explorador. Passe ao subagente quando escopo ou viabilidade forem incertos.        |
| `DOCS/agents/codereviewAgent.md`   | Comportamento do agente revisor. Passe ao subagente após execução de código para revisão de qualidade.     |
| `DOCS/agents/designer.md`          | Comportamento do agente apropriado para realizar mudanças de layout e aprimoramentos visuais do sistema.   |

---

## Especificações

| Arquivo                             | Quando usar                                                                                                                              |
| ----------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------- |
| `DOCS/specs/productVision.md`       | Visão de produto: o problema que o Monet resolve e o papel da IA como meio, não fim. Consulte ao avaliar features ou decisões de design. |
| `DOCS/specs/systemSpecification.md` | Stack tecnológica e decisões de arquitetura do projeto. Consulte para entender restrições técnicas ou verificar versões de dependências. |
| `DOCS/specs/PRD.md`                 | PRD: persona, proposta de valor/diferenciação, inventário de funcionalidades atuais, escopo de plataforma e não-metas. Consulte pra entender público-alvo e o que o Monet deliberadamente não faz. |
| `DOCS/specs/notemark.md`           | Spec das marcas de atenção (v2): trecho marcado com rótulo opcional, persistido como `<mark data-mark>` (botão "Mark" na régua, Ctrl+Shift+M, `==texto==`), menu da marca, lista Marks de revisão com Resolve, seção "Marks" na coluna de cadernos, `has:mark`/`mark:` no Ctrl+P, tool `search_marks`, citação clicável no chat. Consulte ao trabalhar no editor, na busca, na IA ou no chat. |
| `DOCS/specs/tags.md`               | Spec das tags de nota como tema transversal: autocomplete no "+ tag", tag clicável na nota, seção "Tags" com contagem e lista das notas da tag (todos os cadernos) na coluna das notas, `tag:` no Ctrl+P. Consulte ao mexer em tags, na coluna de cadernos ou na busca. |
| `DOCS/specs/noteboard.md`         | Spec do board de notas por tipo: qualquer tipo com propriedade Select/Checkbox vira colunas de cards (config "Board" no modal de tipos, `note_types.board`), seções pelo 2º select com drop, filtro por checkbox, card com modal "Edit note" (Previous/Next) e progresso de tasks, "New" na coluna/seção, boards abaixo de Tasks na coluna de cadernos, painel de IA recolhido no board, `mainArea` único, export CSV no formato do Build your own Radar (description da nota). Consulte ao mexer em tipos de nota, no board ou nos boards de Tasks (`BoardColumns` é comum). |
| `DOCS/specs/mincer.md`             | Spec do Mincer (4º modo do menu): processador de grandes volumes (arquivo, texto colado, gravação sistema+microfone, YouTube, página web com resumo ou só captura), fila FIFO em background no Rust (`mincer_items` no SQLite, um worker, cancelamento, retomada por pedaços em `appData/mincer/<id>/`, toast nativo ao terminar, erros da API legíveis), marcas "New"/"Sent to notebook" por item, gravação com indicador na Toolbar, nível por faixa e Discard, presets de resumo, Settings › Mincer (modelos), saídas Save .md com front-matter, Send to notebook e Send to Chat (grupo Mincer, contexto efêmero 12k/60k), sidecars ffmpeg/yt-dlp fora do git (`npm run sidecars`), o kind `youtube_study` do vídeo do Library (fora do histórico), "Study in Library" na aba YouTube e no item pronto, e o atualizador do `yt-dlp` em Settings › Mincer (cópia em `appData/sidecars`, que vale antes da do instalador). Consulte ao mexer no Mincer, nos sidecars, no grupo Mincer do Chat ou no Settings › Mincer. |
| `DOCS/specs/trackers.md`           | Spec dos trackers de constância (faixa no Calendar, chips na nota do dia, semanas na meta pela quinta-feira, tracker vinculado a tipo de nota), do Log por tipo de nota (config no modal de tipos, visão na coluna das notas, "New session", período por mês de calendário ou janela móvel, grupos e tendência) e da constância nos agentes (resumo do app para Coach, Plan week e /week-review, tool `query_trackers` ligada por padrão com tracker ativo). Consulte ao mexer no Calendar, em tipos de nota, no Coach/Plan week/week-review ou nas tools do Chat. |
| `DOCS/specs/tasksviews.md`        | Spec das visões **Month** (janela de 5 semanas pelo plano, linha compacta, célula que mede a altura, bandeja Overdue/No date, fim de semana compartilhado com o Week, arrasto que muda o do date com o deadline visível e "Move deadline too", painel de IA recolhido) e **Deadlines** (projetos ou TODOS em colunas × faixas pela semana do deadline, `TaskCard` `deadlinesCell`, "N done", arrasto que muda só o deadline na mesma coluna, data ao soltar, roda do mouse rolando com a task no ar), e da regra do "Postponed" (só adiamento conta, de deadline ou de do date; antecipar não; o Undo restaura o total). Consulte ao mexer em `MonthBoard`, `DeadlinesBoard`, `CompactTaskRow`, nas funções de grade de `lib/tasks.ts` ou no `useTaskActions`. |
| `DOCS/specs/radar.md`              | Spec do Radar (novidades sob demanda por escopo, mapa de foco, perfil do Radar, janela por `radar_scope_state` e pedida na mensagem, seguimento sem nova busca, marcadores de candidato, linha do app com escopo, janela e consultas, ações por item), do `/since` (corte desde o último `/since`, data de corte no título) e do Papers (OpenAlex, fundamentais e recentes, fila de leitura no tipo Paper com `PDF:` e "My notes", Open in Library no chat e na nota). Consulte ao mexer nos agentes Radar/Papers, no `/since`, em `search.ts`/`openalex.ts`, na nota Paper ou nas ações por item do Chat. |
| `DOCS/specs/languagestudy.md`      | Spec do estudo de línguas no Library: língua por livro (detecção local, edição, regra de quando as ferramentas aparecem), barra de seleção em duas linhas, Translate (popover, limites e estados), voz (módulo Rust `speech.rs`: catálogo do OpenRouter, formato, cache em `appData/tts`, uso e custo, erros), mini-player e atalhos, vocabulário por livro (tabela `book_vocabulary`, aba, envio ao caderno com toggle e Undo), marca no texto (CSS Custom Highlight) e clique "onde você guardou", professor de língua no chat do leitor, nota de perfil, Retell e Ask for feedback, e as chaves de `localStorage`; o que muda no leitor de vídeo (`sourceNoun`, `minTop` dos popovers, âncora de vídeo). Consulte ao mexer em `Reader.tsx`/`EpubReader.tsx`/`VideoReader.tsx`, em `LanguageTools/`, em `speech.rs`, no Settings › Language ou no chat do leitor. |
| `DOCS/specs/youtubevideo.md`       | Spec do vídeo do YouTube com transcrição sincronizada no Library: "Add video" (leitura do link, mensagens, linhas em preparo com a etapa escrita e as ações de cada estado), item `youtube_study` na fila do Mincer (`mincer_items.study`, fora do histórico), língua falada e escolha da faixa (dublagem automática, `-orig`), os três degraus (legenda do autor, automática com passe de pontuação conferido palavra a palavra, áudio com tempo por clique e custo estimado), arquivo `books/<id>.video.json` e colunas `books.resume_sec`/`video_id`, leitor `VideoReader` (medidas, divisória, larguras), player `youtube-nocookie.com` por `postMessage` atrás de uma interface própria, sincronização e Follow, faixa de controles e teclas, Chat/Notes/seleção com o tempo, recursos de língua no vídeo (Translate pausa, Listen no próprio player, vocabulário, marcas, Retell, Hide text), "Study in Library" no Mincer, atualizador do `yt-dlp` (cópia em `appData/sidecars`), CSP e controle de acesso dos comandos do app (`permissions/app-commands.toml`), políticas do YouTube e chaves de `localStorage`. Consulte ao mexer em `VideoReader/`, `videoStudy.ts`, `study.rs`/`captions.rs`/`punctuate.rs`/`ytdlp.rs`, no formato `video` do Library ou ao criar um comando Tauri. |

---

## Backlog

| Arquivo | Quando usar |
| --- | --- |
| `DOCS/backlog.md` | Bugs e ideias registrados e ainda sem task (com causa conferida no código quando houver). Consulte ao abrir uma task nova ou ao procurar pendências de entregas anteriores. |

---

## Estudos

| Arquivo | Quando usar |
| --- | --- |
| `DOCS/features/central_informacao_study.md` | Estudo (2026-10-17) do Monet como central de informação: uso real em produção, RAG (o que melhorar e o que não fazer), versão online, planilhas/Sheets, MCP, propostas I1–I18 e decisões D1–D7. |
| `DOCS/features/tasks_entregas_study.md` | Estudo (2026-10-17) de Tasks e entregas: uso real, Google Calendar/ICS/Outlook, planilhas/Sheets, versão online, propostas T1–T14 e decisões D1–D6. |
| `DOCS/features/decisoes_study.md` | Estudo (2026-10-17) "entender para decidir": Monet como companheiro de decisão ao lado do Claude Code (dois contextos, `/btw`, hooks, Glossário, Decisões, mapa sem veredito, checklist de aprovação). Fase 0 sem código: system prompt (Anexo A) e bloco "Decisões necessárias" para o pipeline (Anexo B). |
| `DOCS/features/tasks_study.md` | Estudo de Tasks v2 (2026-10-12): visão "num olhar", do date × deadline, Week board. |
| `DOCS/features/tasks_views_study.md` | Estudo (2026-11-21) de duas visões novas em Tasks: **Month** (janela de 5 semanas a partir da atual, linha compacta por task, bandeja Overdue/No date, arrasto muda o do date com o deadline visível na grade) e **Deadlines** (projetos em colunas, semanas do deadline em faixas alinhadas, arrasto muda só o deadline). Traz o eixo de cada visão atual, o uso real em produção, viabilidade, fases e decisões D1–D7. Mockups HTML interativos em `DOCS/features/tasks_views_study/` (abrir num navegador). Implementado em 2026-11-21 (spec em `DOCS/specs/tasksviews.md`). |
| `DOCS/features/language_study.md` | Estudo (2026-11-26) do Library para estudo de línguas: **ouvir** só o texto selecionado ou a página (TTS pelo endpoint de fala do OpenRouter, áudio por frase, mini-player, custo por página), **traduzir** a seleção em popover (sentido no contexto, na língua nativa), **vocabulário** como lista separada por livro, de palavra ou frase, que se leva ao caderno, e **praticar** sem flashcards (recontar na nota, professor de língua no chat do leitor, marca da palavra guardada no texto). Traz o diagnóstico do PDF × EPUB, o uso real em produção, a comparação de vozes e preços, mercado e método, viabilidade, fases 0 a 3 e decisões D1–D10. Mockups HTML interativos em `DOCS/features/language_study/` (abrir num navegador). Implementado em 2026-11-27 (spec em `DOCS/specs/languagestudy.md`). |
| `DOCS/features/youtube_study.md` | Estudo de viabilidade (2026-11-27) de **vídeo do YouTube com transcrição sincronizada no Library**, para estudo de línguas: de onde vem a transcrição com tempo (legendas do YouTube pelo `yt-dlp` do Mincer, passe de pontuação, áudio como terceiro degrau), o player embutido no app (regra de origem do YouTube, mudança mínima de CSP, controle por mensagens, precisão medida), o formato `video` com leitor próprio, a página (vídeo em cima, transcrição embaixo, frase atual marcada), o que cada recurso de língua vira num vídeo, funções de estudo de vídeo, termos e políticas do YouTube, riscos, fases 0 a 3 e decisões D1–D13. Mockups HTML interativos em `DOCS/features/youtube_study/` (abrir num navegador). Implementado de 2026-11-27 a 2026-11-29 (spec em `DOCS/specs/youtubevideo.md`). |
| `DOCS/features/tags_study.md` | Estudo de tags (2026-10-15): dar função ou remover. |
| `DOCS/features/note_types_study.md` | Estudo (2026-10-20) de tipos de nota (globais, opcionais, com propriedades e template), o tipo **TODOS** que substitui o `group` das tasks (migração, chip rico, progresso na lista), diagnóstico e melhoria da busca Ctrl+P (FTS5 verificado) e "+" no handle de bloco do editor. Mercado: só Capacities. Decisões D1–D11. |
| `DOCS/features/note_board_study.md` | Estudo (2026-10-29) de board em cards por tipo de nota (caso do radar tecnológico): colunas = opções de uma propriedade `select`, 2º eixo como subseções, config no modal de tipos (`note_types.board`), sem flag por nota, radar circular fora (export CSV para o BYOR). Exemplo de produção só com estrutura. Veredito: genérico viável. Decisões D1–D11. |
| `DOCS/features/notebook_column_study.md` | Estudo (2026-11-03) da organização da coluna de cadernos (R9): diagnóstico no código, views fixas × cadernos, caderno × subject, Quick Notes fixo, subject "Tasks" fora, Tags/Marks, coluna recolhida; opções A–D com mockups HTML em `DOCS/features/notebook_column_study/` e decisões D1–D13. |
| `DOCS/features/agents_study.md` | Estudo (2026-11-03) de agentes especializados. Critério de superfície: o slash complementa ou julga a nota (bloco de IA não editável) e o chat dá insumo que o usuário apropria. Cobre `/define`, `/critique`, `/docs`, `/expand`, `/week-review` e `/today` no slash e planner, tutor, coach e plan-week no chat. Inclui o agente como prompt + política de contexto + formato + rótulo (`src/lib/agents/`), o seletor de agente no chat, a política de perguntas, o contrato planner → coach (checklist com data no Plan, Capacidade e Livro) e as decisões D1–D17. As fases 2–4 (plan-week, planner, coach, tutor e o contrato do plano) foram entregues em 2026-11-04; a qualidade dos prompts fica para a fase de qualidade. |
| `DOCS/features/mercado_2026-10/` | Pesquisa de mercado bruta (out/2026) que embasa os estudos acima; comece pelo `README.md` da pasta. |

---

## Relatórios

> O `<timestamp>` segue o formato `YYYYMMDDHHmmss` (ex.: `20260526143022`). Para encontrar o relatório mais recente, liste `DOCS/reports/<data-de-hoje>/` e use o arquivo com o maior valor — a ordenação lexicográfica (alfabética) equivale à cronológica.

| Caminho                                                    | Quando usar                                                                                                                                                                  |
| ---------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `DOCS/reports/<DD-MM-YYYY>/taskreport_<timestamp>.md`      | Task Report gerado pelo Orquestrador logo após receber o `user_prompt`. Deve ser aprovado pelo Coordenador antes de qualquer exploração, planejamento ou execução.           |
| `DOCS/reports/<DD-MM-YYYY>/executionreport_<timestamp>.md` | Arquivo principal de andamento da task. O Orquestrador mantém no topo os paths dos documentos gerados e cada agente adiciona sua própria sessão com resumo do que fez.       |
| `DOCS/reports/<DD-MM-YYYY>/explorerreport_<timestamp>.md`  | Relatórios de viabilidade gerados pelo `explorerAgent`. Consulte para embasar decisões de escopo após a aprovação do Task Report.                                            |
| `DOCS/reports/<DD-MM-YYYY>/planreport_<timestamp>.md`      | Planos gerados pelo `plannerAgent`. Consulte antes de delegar ao `codeAgent` quando um plano foi produzido. Não é diário de execução; o andamento fica no `executionreport`. |
| `DOCS/reports/<DD-MM-YYYY>/reviewreport_<timestamp>.md`    | Relatórios de code review gerados pelo `codereviewAgent`. Consulte para decidir os ajustes finais da alteração.                                                              |
