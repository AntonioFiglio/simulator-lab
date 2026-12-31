# Simula | Plano integral de lançamento

Base verificada em dezembro de 2026 em `origin/master` no commit `a5ad2ef`. Execução na branch `codex/launch-readiness`. A meta de qualidade é cumprir cada critério com evidência. O registro em `plans/progresso.md` separa o que foi executado do trabalho que exige condições externas.

## Decisão de produto

Permitir que uma equipe compare propostas e teste a jornada de um produto antes do lançamento. O primeiro estudo é a configuração de uma agenda e sua primeira reserva. A pergunta é se instruções por etapa reduzem bloqueios. O serviço de análise entrega a versão indicada para investigação, motivos, objeções, cobertura, riscos, tentativas falhas e um reteste. O simulador financeiro permanece disponível e independente. O 3D reproduz decisões já gravadas.

## Como trabalhar sem supervisão contínua

1. Conferir `git status`, SHA e versões, usar o checkout do projeto e preservar alterações alheias. Usar Node 22, npm, Playwright e Supabase isolado. Ler instruções do repositório, documentação relevante e último registro. Sem usar credenciais do cliente para testes de destruição ou migração. Não publicar, cobrar, fazer comunicações externas nem alterar produção por inferência.
2. Para cada falha, criar uma reprodução, registrar falha esperada, fazer correção mínima, repetir o teste e ajustar o que falhar. Para cada nova capacidade, definir contrato e casos de aceite antes da integração. Conferir saída persistida, não só código HTTP ou texto da tela.
3. Cada fase é integrada em sequência. Módulos sem arquivos em comum podem ser preparados em paralelo. Rodar teste direcionado em cada parte e, no conjunto integrado, `npm test`, `npm run typecheck`, `npm run build` e `git diff --check`. Fazer teste no navegador para interfaces e repetir a regressão após o último ajuste. Regressão ou teste omitido não conta como aprovação. Separar alterações em commits reversíveis.
4. Registrar etapa, evidência, falha, correção e próximo passo. Retomar do último commit comprovado. Revalidar qualquer evidência afetada por mudança de SHA, dependência, configuração ou contrato. Se um serviço faltar, usar contratos e testes locais claramente identificados, avançar frentes independentes e manter o aceite externo aberto. Jamais repetir uma ação mutante incerta sem antes consultar seu efeito.
5. Preservar leitura dos registros anteriores. Alterações de banco aditivas e testadas em banco isolado. Reverter recursos por configuração ou commit, nunca apagar registros antigos para facilitar a reversão. Ao retomar em outra sessão, começar com este documento, o progresso e a árvore atual. Não depender da conversa para descobrir os próximos passos.

## Fases e verificações

### F0 · Base reproduzível
- Fixar referência, ler documentação, medir suíte e dependências. Atualizar Next.js para uma versão corrigida compatível. Alinhar npm e Yarn, verificar instalação limpa e incluir verificações de integração contínua.
- Testar com servidor e banco locais isolados. Permitir HTTP somente em loopback explicitamente habilitado para desenvolvimento controlado. Usar arquivos ignorados, portas dedicadas e dados fictícios. Não expor credenciais em logs.
- Aceite com os 21 testes anteriores ou suas verificações equivalentes preservadas, compilação sem alerta de versão vulnerável e comandos documentados. O retorno ao ambiente anterior requer restauração conjunta dos arquivos de dependências.

### F1 · Primeiro acesso e demonstração | depende de F0
- Corrigir o conflito entre o identificador fixo da base automática e a validação UUID em `route.ts`. Aceitar apenas o identificador reservado e UUIDs. Conferir criação repetida e isolamento.
- Diversificar a base nova de forma determinística em recência, preço, categoria, frequência e quantidade. Mostrar o número de combinações efetivamente distintas e sua origem fictícia. Não reclassificar execuções antigas. Preservar a carga manual.
- Aceite no fluxo sessão → base → ficha manual → simulação → resultados e replay. Conferir 5.000 perfis, três cenários, 15.000 decisões, soma por segmento, ausência de duplicação, falha de ID arbitrário e ausência de compartilhamento entre espaços.

### F2 · Integridade dos dados | pode ser preparada em paralelo a F1
- Em `packages/ingestion`, preservar valores nativos da planilha e tratar separadores de milhar e decimal. Prévia deve mostrar o valor que será gravado. Pedir confirmação para duas interpretações plausíveis, inclusive após a oitava linha. Marcar formato de importação e orientar reimportação de bases antigas suspeitas.
- Aceite com valores exatos para os três exemplos, inclusive 49,90, 39,90 e 250,00, XLSX de 19,99, datas, IDs com zeros, duplicatas, colunas opcionais, erro de linha, dois formatos regionais. Não modificar bases anteriores ou enfraquecer validação de arquivos.

### F3 · Dinheiro e histórico | independente de F2
- Compartilhar desconto e aumento exatos entre financeiro e simulação. Arredondar ao centavo com empate para longe de zero como regra provisória versionada. Tratar faixa numérica, deltas, sinal, custo ausente, zero e quantidade constante. Abrir análise antiga pelos cenários persistidos até edição explícita.
- Aceite com 4,35 menos 10% igual a 3,92 em ambos, custo unitário separado do mensal, resultado negativo e delta indefinido na base zero. Usar as fórmulas oficiais apenas quando o organizador fornecer especificação e exemplos. Manter indicação de pendência até lá.

### F4 · Qualidade das inferências e perfis | após F1–F3
- Preservar a referência histórica v1. Separar processados, avaliáveis, indecisos e dados insuficientes. Indicar motivo, base, período, categorias comparáveis e peso. Não exibir porcentagem de aceitação ou afinidade quando não houver evidência avaliável. Não transformar falta de histórico em recusa.
- Apresentar segmento, fonte e contexto do perfil. Adicionar necessidades, preferência, restrições e orçamento quando fornecidos ou explicitamente hipotéticos. Usar referência robusta de preço por categoria e período sem inferir poder aquisitivo, saúde ou demografia. Não enviar histórico individual ao modelo.
- Aceite com categorias ausentes, perfis mistos, total por cenário, sem sobreposição de exclusões, outliers, pesos e fontes verificáveis. Exibir resultados anteriores sem inventar classificações.

### F5 · Motor e estudo comparativo | após F4
- Criar um estudo versionado com duas ou três alternativas, tipos físico, digital, serviço, assinatura, projeto, campanha, jornada e modelo de negócio. Incluir pergunta, critério alinhado entre alternativas, benefícios, público, custo ao cliente, periodicidade, restrições, fonte e população. Disponibilizar o fluxo sem compras anteriores.
- Distinguir requisito atendido, violado ou desconhecido. Admitir empate, nenhuma opção e evidência insuficiente. Prioridade para requisitos obrigatórios. Calcular como referência de compatibilidade, nunca como probabilidade de compra. Comparar preços por unidade compatível e testar transições de centavos sem saltos artificiais.
- Aceite com alternativas de preços iguais e necessidades diferentes que mudam o resultado, mudança de texto irrelevante que não muda o resultado, invariância de ordem, conflito, preço ausente, mesmo conjunto de perfis, referências ao histórico e exemplos reproduzíveis. Salvar entrada e avaliação pelo servidor com versão imutável e revisão por cópia.

### F6 · Produto e relatório | após F5
- Dar destaque à pergunta de decisão. Permitir criar, importar perfis agregados, aproveitar ofertas confirmadas, editar critérios, comparar e reabrir resultados. Exibir motivo, evidências, cobertura e recomendação por perfil, objeções, próxima hipótese, exportação e impressão. Preservar financeiro, importação, oferta, voz, histórico e 3D.
- Testar conta sem dados, estudo de exemplo, caminhos incompletos, reteste versionado e recarga. Conferir teclado, mensagens, largura de 390 px e desktop. Corrigir a tabela de agentes, contraste, consultas contínuas desnecessárias e comportamento sem WebGL.

### F7 · Jornadas e controle do executor | após F5
- Preservar o piloto de seis execuções. Ligar missão e três perfis de estudo às versões A e B em ambiente permitido. Registrar instruções, modelo, ação, evidência privada, versão, tempo, consumo, falhas e orçamento por estudo. Adaptador de parceiro com alvos restritos, acesso limitado, dados fictícios e verificação no servidor separada do agente. Não permitir URL arbitrária nem efeitos comerciais reais.
- Aceite com duas versões, falso sucesso, erro de execução, cancelamento, recusa de tarefa fora de escopo, limite de ações, tempo e tokens, inicialização e medição inválidas, ação repetida sem duplicação, reinício e evidências isoladas. Validar modelo externo só com configuração e orçamento disponíveis. Sem simular confirmação externa.

### F8 · Organização, privacidade e acesso | antes de dados de clientes
- Separar demonstração anônima de contas recuperáveis e organizações. Proteger leituras, gravações, downloads e papéis de administrador, analista e leitor no servidor. Preservar acesso anterior e exigir comprovação de posse para vincular laboratório. Usar Supabase Auth para recuperação. Revisar avisos de áudio e IA, retenção de prévias, logs, dados mínimos, capturas e exclusão. Cobrir registros antigos criptografados e novos JSON.
- Aceite com dois espaços, membros com permissões distintas, revogação, recuperação local, expiração sem novo acesso, exclusão sem ressurgimento de dados, mídia privada, chave antiga ausente sem perda. Documentar responsabilidade por backups e revisão da política por quem opera o serviço.

### F9 · Operação, escala e arquivos | depende de F7–F8 para ativação
- Implementar fila persistente optativa com reserva atômica, expiração, renovação, cancelamento, limite de concorrência e custo. Registrar tentativas e versão, rejeitar retomadas incompatíveis antes de gravar. Fazer testes de queda e repetição com dois executores. Preservar modo legado de uma réplica.
- Usar resumos em listagens, ler uma tentativa ao verificar cancelamento, evitar materializar toda exportação na memória e testar arquivo grande. Conferir limites de entrada de importação e áudio no destino final. Separar custo do motor, IA e operação humana. Não multiplicar navegadores sem prova de utilidade.

### F10 · Validação humana e comercial | após F6–F7
- Congelar pergunta, critérios, alertas e versões antes de receber dados reservados. Comparar três perfis × A/B × duas repetições com doze controles genéricos sob orçamento equivalente. Verificar o estado final e separar falha técnica de dificuldade humana. Reservar 12 participantes novos para exploração, uma variante por pessoa sorteada por segmento. Não declarar efeito causal com essa amostra.
- Contar coincidências entre os três alertas de maior prioridade de cada método e dificuldades humanas na mesma etapa e tipo. Medir omissões, divergências, custo por achado, adoção de mudanças e reteste. Registrar quando faltam dados. Para previsões, separar ofertas, períodos e clientes de avaliação e comparar com heurística e popularidade antes de prometer conversão.
- Preparar protocolo, modelo de relatório, custo direto, margem e venda por estudo. Modelar limites e medição de uso antes de assinatura. Validar com cinco entrevistas e três propostas somente por canal autorizado. Pagamentos reais, contratação de fornecedores e prospecção não fazem parte da execução automática. Exigir aprovação de preço, provedor, orçamento e ambiente antes de faturar.

### F11 · Revisão integrada e decisão de lançamento
- Repetir instalação limpa, suíte, TypeScript, compilação, banco isolado, regressão, fluxos autenticados, exportação, testes em navegador e checagem dos arquivos alterados. Documentar configuração, rollback, relatórios e operação. Identificar riscos residuais e proibir que evidência controlada seja usada como homologação.
- Liberar piloto acompanhado apenas com ambiente, privacidade e protocolo validados. Liberar SaaS apenas com acessos, limites, suporte, operação verificada no destino, custo e recompra comprovados. Registrar cada aceite como validado, parcial ou dependente de terceiro. Sem publicação automática.
