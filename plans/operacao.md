# Operação e reversão do piloto

## Repetir a validação local

Ambiente de referência com Node 22.23.2, npm 11.12.1, Docker, Supabase CLI 2.111.0 e Chromium do Playwright. Execute na raiz de uma cópia limpa. O [guia de desenvolvimento local do Supabase](https://supabase.com/docs/guides/local-development/cli/getting-started) orienta a instalação. Reserve 3007 para a aplicação e as portas do projeto em `tests/supabase-test.toml`, em particular 57451 para a API, 57452 para o banco e 57454 para o correio de teste. Use uma máquina de desenvolvimento isolada. A configuração local de Auth serve apenas à suíte.

```sh
set -eu
export NEXT_TELEMETRY_DISABLED=1
npm ci
npx playwright install chromium
npm audit
npm test
npm run typecheck
npm run build
bash tests/local-stack.sh start
trap 'bash tests/local-stack.sh stop' EXIT
npm run test:launch
```

O script da infraestrutura prepara o projeto Docker `simula-local-suite` em `.simula/local-suite`, aplica as migrações locais e confere retenção e exclusão em uma transação revertida. A CLI pode preservar volumes ao parar. Nunca vincule esse projeto a uma instância hospedada. Se `start` falhar, confira o log privado e execute `bash tests/local-stack.sh stop` para o projeto de teste. Não compartilhe os logs brutos, chaves ou caixas de e-mail. O diretório `.simula` é ignorado pelo Git.

A suíte integrada inicia o Next em três configurações, usa credenciais de teste, reinicia o servidor, verifica o histórico, roda os processos de fila e encerra a aplicação. Rejeita banco externo e arquivos de configuração locais do Next. Executa os testes legados em pasta temporária para preservar a sessão anterior. O teste das jornadas usa ações programadas e tarifa fictícia. O áudio sintético verifica o transporte dos bytes. Nenhuma dessas duas etapas chama o provedor. Se a execução falhar, corrija a etapa indicada no log e repita a suíte completa. Conserve a versão, os resultados sanitizados e as configurações ativas sem valores secretos.

## Antes de promover a versão

1. Designar responsáveis por implantação, suporte, pesquisa e dados. Registrar versão da aplicação, configuração de cada processo, histórico das migrações, tamanho das tabelas, espaço livre e janela de reversão. Preparar cópia de segurança e demonstrar uma restauração em base separada. Verificar leitura de registros v1 com a chave original e v2 em JSON. Não substituir uma chave antiga.
2. Ensaiar todas as migrações em cópia isolada e medir o bloqueio de gravações. Usar o arquivo inicial de outubro e os de dezembro em ordem numérica. A 001 de dezembro cria a fila, 002 as contas, 003 o vínculo com o laboratório e a expiração, 004 o agendamento, 005 a auditoria e 006 a consulta paginada de perfis. As colunas geradas da 003 e o identificador por membro da 005 podem ser custosos em bases existentes. O script 004 exige `pg_cron`. Onde não estiver disponível, provisionar uma rotina externa equivalente a cada cinco minutos e documentar a exceção no processo de migração antes de prosseguir.
3. A restrição `simula_workspace_owner` é criada como `NOT VALID`. Ela protege novas gravações, sem comprovar a consistência dos registros anteriores. Investigar o resultado da consulta abaixo com o responsável pelo histórico. Se houver órfãos, interromper a promoção e recuperar o vínculo a partir da fonte válida. Não eliminar esses registros automaticamente. Com zero órfãos, testar a validação da restrição em janela controlada.
4. Aplicar somente após ensaio e autorização do ambiente. Validar duas organizações de teste, um perfil por papel, convite, mudança de organização, revogação, estudo, exportação, simulação, cancelamento e recuperação após reinício. Conferir que a exclusão de uma organização de teste preserva os dados da outra.
5. Definir tempos de recuperação e perda admissível, política de backups, tratamento de solicitações dos titulares, retenção do histórico de acesso e avisos sobre áudio e fornecedores. Revisar a necessidade de cada campo. Pseudonimização dos IDs de pedidos e compradores não remove dados pessoais do texto livre. Usar dados fictícios até a revisão de privacidade.

```sql
select count(*) as registros_sem_laboratorio
from public.simula_records r
where not exists (
  select 1 from public.simula_records w
  where w.workspace = r.workspace and w.kind = 'workspace' and w.id = 'info'
);
```

## Configuração dos processos

Use `.env.example` como referência. O arquivo `apps/web/.env.local` é para desenvolvimento web. Forneça as variáveis dos demais processos pelo ambiente privado de cada serviço. Use HTTPS para Supabase hospedado. Só a suíte local habilita `SIMULA_LOCAL_SUPABASE`. Mantenha chaves administrativas e de provedores no servidor. Não registre cookies, chaves, códigos de uso único, respostas de clientes, áudio ou capturas no monitoramento.

| Componente | Ativação e limite | Como suspender |
|---|---|---|
| Estudos | Ativos por padrão. Até 12 perfis, 12 critérios e três alternativas. | `SIMULA_STUDIES_DISABLED=true` impede criação, revisão, novos lotes vinculados e o protocolo de validação. Abra `/studies` diretamente para ler relatórios salvos. |
| Contas | `SIMULA_ACCOUNTS=true`, `SUPABASE_ANON_KEY` e Auth. Sessão vinculada de 24 horas, convite de sete dias, até 20 membros. | Suspender o recurso impede acesso a laboratórios vinculados até reativação. Não voltar a código que ignore o vínculo. |
| Simulações | Uma réplica web com processamento interno por padrão. Com `SIMULA_QUEUE_MODE=true` na web e no processo separado, iniciar `npm run queue:work`. | Drenar ou cancelar pendências antes de parar os processos e alterar o modo nos dois lados. |
| Agentes | `SIMULA_AGENT_MODE=true`, um executor e credencial `SIMULA_AGENT_TOKEN` de um lote por até uma hora. Usar `npm run agents:run` apenas com provedor e orçamento aprovados. | Desligar, cancelar as tentativas ainda abertas, confirmar término e revisar efeitos incertos antes de repetir. |
| Integração de agenda | `SIMULA_PARTNER_MODE=true` com porta e credencial do ambiente de teste permitido. | Retirar o modo após encerrar as jornadas. Conferir o estado final pelo parceiro. |
| Chat e voz | `OPENAI_API_KEY`. A conversa e a transcrição usam configuração distinta das jornadas. | Sem chave, usar ficha manual. Monitorar o orçamento de chat e áudio separadamente. |

### Contas e armazenamento

O cookie anônimo dura 30 dias. A confirmação de posse por e-mail vincula a sessão atual e invalida o acesso anônimo anterior. Configure o modelo de e-mail do Supabase Auth com `{{ .Token }}` ou permita copiar o endereço de `{{ .ConfirmationURL }}` sem abri-lo. Em produção validar SMTP, entrega, limites e expiração. O administrador autoriza membros, consulta os 50 eventos mais recentes e exclui a organização. O analista opera experimentos. O leitor consulta estudos e resultados compartilhados. A troca de organização invalida alterações de abas desatualizadas. A identidade de Auth é independente do laboratório.

- Verificar a execução de `select public.simula_expire_previews()` a cada cinco minutos. A rotina remove prévias e partes com uma hora ou mais, sem depender de novas visitas.
- Montar o mesmo volume privado absoluto em `SIMULA_AGENT_ARTIFACTS_DIR` para web, executor e limpeza. Agendar `npm run captures:expire` diariamente. `SIMULA_CAPTURE_DAYS` aceita 1 a 365 dias, com padrão de sete. A consulta bloqueia arquivos expirados mesmo antes da limpeza. A exclusão precisa alcançar o volume. Definir separadamente expurgo de backups, registros do provedor, contas de Auth e ambiente do parceiro.
- Avaliar limites do destino com [as restrições da hospedagem](https://vercel.com/docs/functions/limitations). A interface divide arquivos acima de 4 MiB em partes de 2 MiB. O limite total é 10 MiB para dados e 8 MiB para áudio. Conferir transferência e montagem, memória, duração e exportação completa de 15.000 decisões em fluxo de lotes de 250. Repetir com 50 mil linhas no ambiente de destino. Executar um teste de carga antes de ampliar o público.

### Execução, alertas e falhas

O modo de fila cobre o motor determinístico. Um processo faz uma reserva por vez. Para processar até uma tarefa, use `npm run queue:work -- --once`. A reserva padrão dura 60 segundos e é renovada. Apenas um trabalho do mesmo laboratório pode ocupar a fila ativa. O processo anterior perde autorização de escrita se a reserva expirar. Após três tentativas, verificar o erro antes de retomar explicitamente. Em caso de incompatibilidade preservar o histórico e criar uma simulação nova. Evitar processar o mesmo ambiente simultaneamente nos modos interno e de fila.

A aplicação continua limitada a uma réplica web por causa dos controles de concorrência de upload, chat e jornadas. Com a migração 006, o PostgreSQL percorre o JSON e envia só a página de 50 perfis ou o lote de até 250 perfis do replay. Registros v1 e instalações sem essa função usam a leitura integral anterior. A importação, o motor e o cálculo de referências ainda podem materializar uma base em memória. A existência de configuração da Vercel não garante volume persistente, processo contínuo ou exclusão mútua entre instâncias. Hospedar a fila e o executor em processos próprios. Não ativar múltiplas réplicas web antes de migrar esses controles para armazenamento compartilhado e repetir testes de carga e recuperação.

Para as jornadas, o teto padrão de 288 mil tokens por estudo comporta 24 tentativas. Configurar tarifa e tetos de estudo e laboratório conforme o [guia do executor](jornadas.md). Registrar custos observados separados das reservas. Conferir limites diretamente no provedor e reconciliar a fatura. Um valor estimado em reais não cobre taxas de terceiros ou chamadas de outros recursos.

Antes de abrir o serviço, ligar alertas para fila sem consumo, reservas vencidas, falhas recorrentes, crescimento de armazenamento, falha de expurgo, respostas 413/5xx e aproximação do teto de gastos. Registrar contagens, durações e versões. Conferir resposta do operador com uma interrupção controlada. Critérios de suspensão imediata incluem acesso entre organizações, restauração inviável, duplicação de reserva e divergência financeira. Suspender novas gravações, preservar evidências minimizadas, desativar o recurso afetado, restaurar a última aplicação compatível e repetir os testes de aceitação. Não remover tabelas em uso nem restaurar backups por cima de gravações recentes sem reconciliação.
