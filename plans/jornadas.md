# Jornadas de agendamento

O laboratório exercita uma agenda fictícia isolada. A missão é cadastrar Consulta com duração de 30 minutos, liberar 09:00 e reservar esse horário para Cliente fictício. O navegador só pode interagir com o HTML de teste fornecido no repositório. O piloto mede dificuldades nessa jornada. Não comprova conversão, aceitação do produto completo ou usabilidade de uma aplicação de produção.

## Preparação

1. Execute uma instância local do aplicativo com `SIMULA_AGENT_MODE=true` e um único executor por vez. A fila distribuída de simulações não controla este executor. Instale o Chromium com `npx playwright install chromium`.
2. Prepare o piloto padrão pela tela Agentes ou por `POST /api/agents/batch` com `{}`. São três personagens, A sem ajuda e B com um guia. Para associar um estudo use o corpo abaixo, com o identificador de um estudo revisado de três perfis e duas alternativas.

```json
{"studyId":"<UUID>", "repetitions":2, "controls":true, "target":"fixture"}
```

3. O estudo usa por padrão duas repetições sem os controles. Uma repetição é aceita para seis tentativas. Os doze controles opcionais da configuração completa usam um contexto genérico sob o mesmo teto. Cada tentativa guarda o estudo, o índice do perfil, a repetição, a variante, a versão e o sinal de controle. Registre o protocolo antes de examinar os achados.
4. Apenas a resposta ao critério **Orientação inicial** altera a tela. Estudos vinculados devem declarar Sim em uma versão e Não na outra. Respostas ausentes, desconhecidas ou iguais impedem o lote. O piloto sem estudo usa A sem guia e B com guia. Os papéis sintéticos traduzem somente as preferências estruturadas de orientação inicial, três acessos simultâneos e exportação de reservas. Para os três perfis hipotéticos do piloto, o executor também usa a descrição fixa do modelo de estudo se o nome e o contexto coincidirem exatamente. Os controles não têm esse contexto. Sem correspondência ou preferência conhecida, o papel fica genérico. Nenhum nome, histórico, fonte, descrição ou texto livre do estudo vai ao modelo. As duas últimas características são contexto. A agenda não implementa exportação nem acesso concorrente.
5. Gere uma credencial em `POST /api/agents/access` com a sessão autorizada. Use o campo `token` em `SIMULA_AGENT_TOKEN` no ambiente privado do processo. Expira em uma hora e a próxima emissão invalida a anterior. Só permite listar e executar o lote em questão. Cancele o lote ou rotacione a credencial para interromper o acesso antes disso. Não registre segredos no navegador, shell compartilhado ou repositório. `SIMULA_SESSION` é a alternativa legada com as permissões da sessão. Em contas vinculadas, use sempre a credencial restrita. Ela prevalece se as duas variáveis existirem.
6. Defina `SIMULA_BASE_URL` com a origem local, por padrão `http://127.0.0.1:3000`. Somente com provedor autorizado e orçamento confirmado, configure `OFFER_AI_URL` em HTTPS, `OFFER_AI_KEY` e `OFFER_AI_MODEL`. A partir da raiz execute `npm run agents:run`. O executor recusa redirecionamentos. Uma chamada envia a instrução, papel sintético, missão e observação da agenda fictícia ao provedor.

## Orçamento, verificação e falhas

Cada tentativa permite até 20 ações, 120 segundos e 12.000 tokens. A reserva por estudo usa `SIMULA_AGENT_STUDY_TOKEN_LIMIT`, por padrão 288.000. Um lote de 6, 12 ou 24 tentativas requer respectivamente 72.000, 144.000 ou 288.000 tokens livres. Uma tentativa iniciada mantém a reserva integral, inclusive se o executor cair ou a medição estiver ausente. A tela mostra o consumo informado pelo provedor e pode subestimar o consumo se a medição falhar. A medição cobre o executor de jornadas. A conversa de oferta e a transcrição têm configuração separada.

### Teto financeiro opcional

Os três parâmetros abaixo pertencem ao servidor web. Sem eles o piloto continua usando o limite em tokens. Para estimar custos sem impor teto, defina só a tarifa. Para limitar as jornadas em reais configure também um ou ambos os tetos.

| Variável | Uso |
| --- | --- |
| `SIMULA_AGENT_MAX_BRL_PER_MILLION` | Tarifa positiva em reais por milhão de tokens. Use a maior tarifa entre entrada e saída entre os modelos autorizados, com até seis casas decimais. |
| `SIMULA_AGENT_STUDY_LIMIT_BRL` | Limite acumulado de cada estudo, incluindo controles e repetições, com até dois decimais. |
| `SIMULA_AGENT_WORKSPACE_LIMIT_BRL` | Limite acumulado de todas as jornadas do laboratório, inclusive o piloto sem estudo, com até dois decimais. |

Use ponto decimal e até nove algarismos inteiros. Remova as variáveis que não usa. Um teto zero impede novas tentativas no escopo correspondente. Valor vazio, inválido ou teto sem tarifa bloqueia o preparo do lote e o início de execuções. O servidor verifica o lote inteiro antes de gravar e cada tentativa antes de autorizá-la. Uma mudança de política interrompe a execução na próxima consulta do executor. A chamada que já estava em andamento pode terminar.

Cada reserva equivale ao teto de tokens multiplicado pela tarifa e dividido por um milhão, com arredondamento para cima ao centavo por tentativa. A reserva permanece depois do início, inclusive em caso de cancelamento ou erro. Se o consumo informado exceder o teto, vale a quantidade maior. O servidor guarda a tarifa da tentativa e usa a tarifa vigente para o histórico que ainda não tem tarifa registrada. Não há reinício mensal automático.

O valor é uma estimativa conservadora de tokens. Tarifas fixas, impostos, câmbio, processamento de áudio ou outros encargos podem alterar o valor cobrado. Configure um limite de gastos diretamente no provedor e confirme a tarifa antes de usar uma credencial real.

Uma tentativa do estudo exige estado final válido e repetição coerente das ações registradas pelo servidor. O relato de conclusão sozinho não basta. Falta de uso válido, falha de inicialização ou ação fora da missão interrompem o executor daquela tentativa. O resumo exclui falhas técnicas e interrupções por tempo, ações ou tokens das tentativas avaliáveis, inclusive para registros antigos. Esses casos não fornecem evidência de rejeição humana.

O cancelamento permanece disponível com o modo desligado. Uma ação em andamento pode terminar antes do próximo controle. Após queda, o navegador não é retomado. As execuções prontas ainda podem ser processadas ao reiniciar. Cancele as interrompidas e aguarde o encerramento ou os cinco minutos de proteção desde a reserva antes de preparar outro lote. Não repita uma mutação de efeito incerto. Consulte o registro primeiro.

## Adaptador de sandbox

Ativação opcional apenas no servidor web. Use `SIMULA_PARTNER_MODE=true`, `SIMULA_PARTNER_PORT` entre 1024 e 65535 e `SIMULA_PARTNER_TOKEN` com 32 a 256 caracteres alfanuméricos ou `._~-`. Configure exclusivamente um ambiente descartável de testes em loopback, sem efeitos reais ou comunicação com clientes. Selecione `target: "partner"`. Não há parâmetro para URL ou navegação livre.

O navegador continua usando o formulário controlado. O servidor envia operações com credencial Bearer apenas para `http://127.0.0.1:<porta>/sandbox/booking-v1/<UUID da tentativa>/<A ou B>/`, sem redirecionar e com até quatro segundos por requisição. O adaptador deve aceitar só essas operações e uma chave de idempotência por tentativa e operação. Cada PUT tem `sandbox: true` e `guided: boolean` além dos campos da tabela.

| Rota relativa | Campos e resposta |
| --- | --- |
| PUT service | `service: "Consulta", duration: 30`, resposta 2xx |
| PUT availability | `availability: "09:00"`, resposta 2xx |
| PUT booking | `customer: "Cliente fictício", time: "09:00"`, resposta 2xx |
| GET state | JSON com `sandbox: true`, `id`, `variant` e `state` |

O estado contém `service`, `duration`, `availability` e `bookings` com até uma reserva contendo `id`, `customer` e `time`. O GET é independente da resposta do agente. Divergência ou indisponibilidade impede o sucesso. O teste usa servidor local temporário. A homologação com parceiro requer autorização e implementação dele. Desative o adaptador retirando a variável de modo. Mantenha o ambiente de testes e a credencial estáveis durante o lote.

## Evidências e regressão

Cada execução nova salva PNGs em uma pasta privada por UUID em `.simula/agents`. Use o mesmo volume no aplicativo e no executor. Para caminho diferente configure `SIMULA_AGENT_ARTIFACTS_DIR` com o mesmo diretório privado absoluto nos dois processos, fora da raiz pública. A exclusão do laboratório precisa alcançar esse volume. O operador responde por backups e retenção do sandbox e do provedor.

Para validar sem chamadas externas execute `node --conditions=react-server --import tsx --test tests/agent*.test.ts tests/browser.test.ts tests/executor-errors.test.ts`. A suíte usa respostas controladas com Chromium e um contrato HTTP de loopback.
