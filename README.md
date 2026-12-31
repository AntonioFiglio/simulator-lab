# Simula — Consumer Simulation Lab

Compare duas ou três versões de um produto, serviço ou projeto com os mesmos perfis sintéticos. Abra **Estudos** para começar sem importar dados. Use **Criar piloto de jornada** para investigar a primeira reserva em uma agenda de teste. O simulador financeiro mensal e a simulação de compras continuam independentes.

Consulte o [plano completo](plans/lancamento.md), o [registro de validação](plans/progresso.md), o [protocolo de mercado](plans/piloto.md) e a [operação do piloto](plans/operacao.md).

**FÓRMULAS OFICIAIS PENDENTES.** Os documentos não contêm as fórmulas da organização. O motor disponível é demonstrativo e não representa homologação do desafio. O chat de nova oferta utiliza GPT-4o-mini e requer `OPENAI_API_KEY`; sem a chave, a ficha pode ser preenchida manualmente.

## Executar

Requer Node.js 22, npm e Supabase. Para validar sem produção, use o [ambiente isolado](plans/operacao.md).

1. Em banco de teste, aplique os arquivos de `supabase/migrations` em ordem cronológica. Verifique a disponibilidade de `pg_cron` para a migration 004. As contas e a fila têm ativação separada.
2. Copie `.env.example` para `apps/web/.env.local`.
3. Configure `SUPABASE_URL`, `SUPABASE_SECRET_KEY` (ou a chave legada `SUPABASE_SERVICE_ROLE_KEY`). Não é necessária uma chave de criptografia para novos registros.
4. Nunca use o prefixo `NEXT_PUBLIC_` para as chaves de servidor.

```sh
npm ci
npm run dev
```

Se preferir Yarn, use `yarn install` e `yarn dev`. A configuração `.yarnrc.yml` usa `node-modules` para compatibilidade com o Turbopack.

Abra http://127.0.0.1:3000. O workspace **Meu laboratório**, quando ainda não possui bases, recebe automaticamente um preset com 5.000 perfis fictícios ao abrir a aplicação. Bases existentes são preservadas. Outros workspaces podem usar **Importar dados → Carregar demonstração**. A base demonstrativa é armazenada no seu projeto Supabase. Os dados individuais de compra ficam fora das chamadas de IA. O executor opcional usa papéis sintéticos estruturados.

```sh
npm run typecheck
npm run build
npm start
```

Pare `dev` antes de iniciar `start`. Os scripts mantêm o servidor restrito ao endereço local. A persistência usa o Supabase configurado. Sem configuração válida, a API retorna erro 503 explicativo e não cria um banco alternativo.

## Deploy na Vercel

Mantenha o **Root Directory** na raiz do repositório (`.`), onde estão `package.json` e `vercel.json`. A configuração versionada define o framework Next.js, executa `npm run build` e informa **Output Directory: `apps/web/.next`**. O script compila `apps/web`; por isso a saída não fica em `.next` na raiz.

O build local não homologa a hospedagem. A fila requer um processo contínuo e as capturas dependem de um volume privado persistente. Respeite a restrição de uma réplica web e valide os limites de entrada, saída e duração no destino. Veja o [roteiro de operação](plans/operacao.md).

## Estudos de compatibilidade

Em `/studies`, crie um estudo ou abra um exemplo. Revise fontes, critérios, necessidades, pesos e orçamento. O servidor calcula e salva uma versão. Revise uma cópia para testar uma modificação sem alterar a anterior. Aplique a mesma matriz a produtos físicos ou digitais, serviços, assinaturas, projetos, campanhas, jornadas e modelos de negócio. É possível imprimir e exportar os resultados.

O índice `compatibility-v2` pondera perfis com dados suficientes para todas as alternativas. Uma restrição violada elimina a alternativa para aquele perfil. Um dado faltante pode deixar a comparação inconclusiva. A referência histórica considera a mediana das medianas de preço unitário por comprador, na mesma categoria, sem inferir orçamento. O índice só avalia a matriz e os preços. O texto ajuda a equipe a revisar a proposta. A validação com pessoas aceita três perfis, duas variantes e doze sessões. Os achados têm origem declarada e ainda exigem comparação humana independente.

## Jornada disponível

1. **Financeiro:** informe um produto, um mês, preço unitário, quantidade vendida e custos totais mensais. Ajuste desconto e aumento de custos. Veja três cenários lado a lado, fórmulas, substituições, resultados e diferenças absolutas/relativas. Salve e recarregue análises.
2. **Importação:** envie CSV, XLSX ou XML; revise a prévia e o mapeamento; escolha Brasil ou internacional. Exemplos fictícios nos três formatos estão disponíveis na tela e em `apps/web/public/examples/`.
3. **População:** consulte qualidade, identificação, duplicatas, rejeições, segmentos e perfis com histórico. Transações sem cliente persistente aparecem agregadas por categoria e não são transformadas em indivíduos inventados.
4. **Oferta:** converse por texto ou voz com GPT-4o-mini. Em cerca de 3–5 interações, revise a ficha editável com nome, descrição, tipo, categoria, preço, custo opcional, benefícios e público opcional. A transcrição aparece para revisão antes do envio. Confirme para configurar a simulação; ela não começa automaticamente.
5. **Simulação:** escolha base, oferta revisada, população/segmentos e parâmetros. O motor processa lotes de 250 e registra uma decisão por cliente por cenário. A base demonstrativa gera **15.000 decisões: 5.000 × 3 cenários**.
6. **Laboratório:** mundo isométrico original, até 36 avatares por amostra, reprodução das decisões persistidas, cartões de inventário apenas para aceitação, seleção/inspector, pausa, velocidade, foco e alternativa tabular. A seed controla a ordem visual; as decisões são determinísticas.
7. **Resultados:** totais, aceitação sintética, comparação dos cenários, distribuição por segmento, cobertura, fontes e exportação JSON.
8. **Privacidade:** informações de retenção e exclusão confirmada de todos os registros do workspace.

## Financeiro

O custo informado é o **total mensal**, não o custo por unidade. A quantidade permanece fixa nos três cenários e não depende da população simulada.

Regras provisórias:

- Receita = preço × quantidade.
- Resultado = receita − custos totais mensais.
- Desconto altera somente o preço; aumento de custos altera somente o custo mensal.
- Δ absoluto = cenário − atual.
- Δ relativo = Δ absoluto ÷ |atual| × 100, indefinido quando atual = 0.
- A regra provisória `provisional-monthly-total-v2` arredonda ao centavo, com empates afastados de zero. O preço é arredondado antes do cálculo da receita. Análises antigas abrem com seus valores salvos.

O contrato `FinancialRule` em `packages/financial-engine/index.ts` permite substituir as fórmulas por implementação tipada, com versão, indicação oficial e memória de cálculo. Não usa `eval` nem executa fórmulas recebidas do navegador. Quando as fórmulas forem fornecidas, substituir o adaptador e ajustar os rótulos de status; não basta mudar `official` para true.

## Dados e inferências

Limites: 10 MB, 50.000 linhas e 100 colunas. XLSX importa a primeira planilha, rejeita células com fórmulas e limita a expansão do ZIP a 40 MB. XML rejeita DTD e entidades externas. CSV exige cabeçalhos. Datas ISO são aceitas em ambos os formatos regionais. Quantidades positivas e preços não negativos são obrigatórios. IDs são normalizados com NFKC e espaços externos removidos, preservando maiúsculas/minúsculas e zeros à esquerda.

Duplicata é a repetição exata de cliente/pedido/data/produto/quantidade/preço. Se o arquivo contiver linhas legitimamente idênticas, consolide-as na origem. Não se infere que IDs distintos correspondem à mesma pessoa.

Recência é calculada em relação à última data da base. Segmentos usam prioridade explícita: inatividade, diversidade de categorias, ticket alto, recorrência e faixa habitual. Uma base homogênea pode ter menos segmentos; o sistema não força grupos artificiais para atingir cinco. Não deriva demografia ou personalidade.

Motor `heuristic-evidence-v1`: pontuação base 0,50; categoria observada +0,20; preço dentro da faixa observada +0,15; preço acima de 1,5× do máximo observado −0,35; pelo menos três pedidos +0,10; inatividade superior a 90 dias −0,25. Aceita a partir de 0,70; rejeita até 0,35; demais indecisos. Em novas execuções, se faltar categoria ou faixa válida, o perfil fica sem pontuação e fora da taxa de aceitação. Para compatibilidade, nas exportações o contador de dados insuficientes é um subconjunto de `undecided`. Nos registros antigos sem essa separação, consulte o total original. Essas regras são premissas exploratórias, **não probabilidades calibradas**. Custo não altera aceitação quando o preço ao consumidor é mantido.

## Persistência, segurança e operação

- Supabase PostgreSQL acessado por `@supabase/supabase-js` exclusivamente no servidor. Banco embutido, drivers de conexão direta e fallback local foram removidos. A estrutura é criada pelas migrações versionadas, não durante requisições.
- Tabela `public.simula_records` com RLS habilitada e sem permissões para `anon`/`authenticated`. Somente o backend usa a chave secret/service role; a autorização e o filtro por workspace continuam obrigatórios em todas as operações. A chave administrativa ultrapassa RLS, portanto nunca é entregue ao navegador.
- Listagem paginada por cursor evita truncamento no limite da API do Supabase. Falhas de configuração, migration e conectividade são apresentadas como indisponibilidade, nunca como uma lista vazia.
- Registros JSON tipados por domínio, indexados por workspace, tipo e ID. Dados de decisões/eventos são gravados por lote. Eventos só são produzidos após leitura de confirmação das decisões persistidas.
- Novos registros são armazenados como JSON no Supabase, sem criptografia adicional da aplicação. Registros antigos AES-256-GCM continuam legíveis quando a chave original `SIMULA_ENCRYPTION_KEY` está configurada; sem ela, a leitura desses registros retorna erro explícito, sem apagar ou substituir dados.
- A sessão anônima usa cookie HttpOnly de 30 dias. O vínculo por e-mail é opcional. Administradores gerenciam membros e exclusão, analistas operam estudos, leitores consultam resultados agregados. Clientes próprios com sessão vinculada enviam `X-Simula-Scope` de `GET /api/state` nas mutações. Depois de uma troca de espaço, recarregue a tela e descarte os dados anteriores.
- Os identificadores de cliente e pedido são pseudonimizados com HMAC por workspace. Prévia e partes expiram em uma hora. A limpeza em banco exige a rotina agendada. Outras colunas, textos e nomes ainda podem conter informação pessoal. A exclusão remove o workspace ativo e capturas do volume compartilhado. A identidade em Auth e os backups têm política própria.
- Por padrão, o motor usa `after` em uma réplica. Com `SIMULA_QUEUE_MODE=true`, simulações são enfileiradas e exigem `npm run queue:work` em processo separado. Chat, upload e piloto de navegação continuam exigindo uma réplica web. Consulte os [limites operacionais](plans/operacao.md) antes de hospedar.

## IA e voz na nova oferta

Configure `OPENAI_API_KEY` em `apps/web/.env.local` e reinicie o servidor. A conversa usa **GPT-4o-mini**, sem alteração automática do modelo. A transcrição usa `OFFER_TRANSCRIPTION_MODEL` (default `gpt-4o-mini-transcribe`) e é independente do modelo de conversa.

Roteiro: ideia/problema/público → proposta → preço → revisão. O chat aproveita respostas anteriores e evita prolongar a conversa por custo ou público desconhecidos. A ficha pode ser corrigida diretamente; cada edição remove o aceite anterior. Confirmação cria uma oferta revisada e abre a configuração da simulação.

Conversa e rascunho ficam armazenados como JSON no Supabase, isolados por workspace. Edite a ficha e envie uma mensagem ou confirme para persistir ajustes manuais. Nova conversa substitui o rascunho, sem apagar ofertas confirmadas. O áudio é enviado à OpenAI para transcrição e revisado antes do envio ao chat. Acima de 4 MiB, o navegador envia partes que ficam temporariamente criptografadas no banco até a montagem ou expiração. Evite dados pessoais.

Limites: 60 s por gravação na interface, 8 MB por áudio, 4.000 caracteres por mensagem, 20 interações por conversa, 60 chamadas/hora/workspace e timeout de 30 s. Falhas preservam o texto para nova tentativa. Sem microfone, digite; sem chave, use a ficha manual. Execute uma réplica do servidor.

O endpoint legado `offer/interpret` permanece compatível com `OFFER_AI_URL`, `OFFER_AI_KEY` e `OFFER_AI_MODEL`; ele não alimenta o novo chat. Credenciais nunca são entregues ao navegador.

Referências: [Structured Outputs](https://developers.openai.com/api/docs/guides/structured-outputs), [GPT-4o-mini](https://developers.openai.com/api/docs/models/gpt-4o-mini) e [transcrição](https://developers.openai.com/api/docs/guides/speech-to-text).

## Organização

```text
apps/web/app/                   aplicação Next.js e API
apps/web/components/            formulários, dashboards e inspector
apps/web/components/lab-3d/     cena original e estado de reprodução
apps/web/lib/                   cliente Supabase, persistência, leitura de registros legados e dados fictícios
supabase/migrations/            estrutura PostgreSQL e políticas de acesso
packages/contracts/            contratos de domínio
packages/financial-engine/     cálculo independente e adaptador de fórmulas
packages/studies/              comparação por perfil e matriz de critérios
packages/validation/           protocolo e comparação com observações
services/agents/               jornada de agendamento em navegador
services/queue/                fila opcional do motor determinístico
packages/ingestion/             parsers, validação e pseudonimização
packages/profiling/             RFM e segmentação
packages/offer-understanding/   interpretação e contrato do provedor
packages/simulation-core/      decisão determinística e eventos
services/workers/              lotes, checkpoints e retomada
```

Rotas disponíveis em `/`, `/studies`, `/studies/[id]`, `/agents`, `/agents/[studyId]`, `/financials`, `/data/import`, `/customers`, `/offers/new`, `/simulations/new`, `/simulations/[id]/lab`, `/simulations/[id]/results`, `/simulations/[id]/financials`, `/settings/privacy`. O roteador catch-all mantém essas URLs usando componentes pequenos por fluxo.

## Piloto de agentes interativos

Siga o [guia da agenda](plans/jornadas.md). Por padrão está desligado. Há um lote fixo de seis tentativas e lotes vinculados a estudos, com até 24 tentativas ao incluir controles. O teste usa navegador Chromium com formulário local controlado e integração opcional com uma API de testes em loopback. O executor admite uma credencial restrita ao lote. Não se devem usar contatos, pagamentos, credenciais ou operações de produção.

## Validação reproduzível

Use Node 22, Docker e Supabase CLI. Em uma cópia limpa sem credenciais de provedores, execute da raiz do repositório:

```sh
npm ci
npx playwright install chromium
npm audit
npm test
npm run typecheck
npm run build
bash tests/local-stack.sh start
npm run test:launch
bash tests/local-stack.sh stop
```

A suíte integrada inicia e encerra a aplicação na porta 3007 e usa somente o Supabase local de teste. Encerre o banco mesmo se alguma verificação falhar. O relatório fictício gerado pelo Chromium fica em `.simula/launch/relatorio-exemplo.pdf`. Consulte os [resultados e pendências](plans/progresso.md) e o [procedimento de operação](plans/operacao.md). [VALIDATION.md](VALIDATION.md) preserva o histórico das versões anteriores.
