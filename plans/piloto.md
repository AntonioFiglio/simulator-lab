# Piloto acompanhado de decisão de produto

## Pergunta e compromisso inicial

Uma empresa que fornece sistemas de agendamento precisa escolher entre duas versões do cadastro. A versão A mantém a interface atual. A versão B acrescenta uma indicação da próxima etapa. Fixar preço, dispositivo, dados iniciais, tarefa e regras de agendamento. O objetivo verificável é criar o serviço Consulta de 30 minutos, liberar 09:00 e encontrar exatamente uma reserva para Cliente fictício nesse horário. Se o parceiro tiver outra tarefa, criar e validar um adaptador separado antes de executar a jornada.

O produto entregue é uma recomendação revisável de correção ou uma conclusão inconclusiva. Um índice alto no editor indica alinhamento com as hipóteses declaradas. Não comprova que alguém completou a tarefa.

## Antes de rodar

1. Responsável de produto registra pergunta, versões dos dois fluxos, missão, critérios obrigatórios, fonte de cada perfil, roteiro, orçamento autorizado e decisão que depende do estudo. Usar o modelo de jornada em Estudos. Os perfis iniciante, equipe digital e migrante são exemplos editáveis. Não reutilizar nomes ou transcrições de participantes como entrada.
2. Engenharia identifica o ambiente de teste autorizado e reiniciável, conjunto de operações sem efeitos externos, forma de limpar o estado e consulta de verificação. Executar um controle conhecido com sucesso e um sem reserva. Suspender o parceiro se o verificador não distinguir ambos. A demonstração atual usa o HTML controlado com API de parceiro opcional, conforme [contrato de jornada](jornadas.md).
3. Pesquisa define antes da coleta os códigos de etapa e dificuldade, além das regras para identificar ajuda, abandono e indisponibilidade. Exemplos de códigos são `disponibilidade | instrução ausente` e `reserva | confirmação ambígua`. Não mudar a taxonomia ao ver a lista de acertos. Usar um observador que não tenha lido as previsões, com formulário separado se necessário.
4. Validar autorização e minimização com quem responde pelos dados. Usar só registros fictícios até aprovação. Limitar os arquivos, restringir os membros, registrar prazos, remoção e atendimento às solicitações. O laboratório não recruta pessoas nem administra consentimentos.

## Execução e aceite

| Etapa | Procedimento | Evidência |
|---|---|---|
| Comparação | Confirmar a mesma matriz para duas propostas e três perfis. Guardar JSON e versão. | Cobertura, critérios, objeções, divergências, fontes e limitações. |
| Navegação | Rodar 3 perfis × 2 versões × 2 repetições e 12 controles genéricos. Usar o mesmo modelo, tarefa, conjunto de ações e teto. | Estado verificado, eventos, captura privada, versão, duração, tokens e resultado por tentativa. Repetições medem estabilidade, sem equivalência com pessoas adicionais. |
| Previsões | Por método, deduplicar por etapa e tipo. Ordenar pelo número de tentativas afetadas, desempatar por bloqueio da tarefa e depois pelo código em ordem alfabética. Registrar até três. | Congelar em Validação com pessoas antes de abrir as observações. Os campos de custo e totais são declarados pela equipe. Reconciliar com o executor e a fatura. |
| Pessoas | Reservar 12 pessoas novas, quatro por segmento. Usar a próxima atribuição sorteada, duas A e duas B por segmento. Cada participante vê uma versão. Não orientar. | Registrar somente código de sessão, conclusão ou bloqueio, falha técnica e códigos de dificuldade. Se o ambiente falhar, separar da avaliação de usabilidade. |
| Comparação final | Abrir os achados apenas após fechar as 12 sessões. Conferir a correspondência exata da mesma etapa e tipo, uma vez por código. | Acertos entre os alertas registrados, omissões, não confirmados e custo por confirmação de cada método. Sem confirmação o custo unitário fica indefinido. |
| Reteste | Priorizar problema confirmado que impede a tarefa. Registrar ação, motivo, responsável fora da base, versão corrigida e reteste por cópia. | Repetir nas mesmas condições. Registrar se o problema voltou, se houve adoção e se ocorreu novo pedido ou recompra. |

A comparação é exploratória. Falhas técnicas e custos desconhecidos tornam a comparação de eficiência inconclusiva. A diferença de conclusão entre dois grupos de seis não estabelece causalidade. Repetir em estudos independentes antes de afirmar superioridade sobre um controle. Interromper expansão se os perfis só repetirem o achado genérico ou custarem mais sem benefício confirmado.

Para uma futura avaliação de conversão, separar clientes, ofertas e períodos de calibração dos de avaliação. Fixar motor, ponto de corte, métricas e tolerância antes de conhecer os resultados reservados. Comparar ordem das variantes, empates, cobertura por segmento e erro em relação à popularidade e à regra histórica. Usar exposições e recusas observadas com denominador conhecido. Um arquivo de compras sozinho não fornece esse denominador. Para previsão probabilística, avaliar calibração e incerteza em nova amostra. Manter qualquer alegação de previsão desativada até essa evidência existir.

## Viabilidade comercial

A primeira oferta é um estudo acompanhado, com duas versões de uma jornada, evidências privadas e um reteste. Entrevistar cinco responsáveis por produto ou pesquisa com uma decisão de lançamento recente. Perguntar pela última mudança adiada, método usado, tempo até a decisão, consequência de errar, acesso ao ambiente e quem aprovaria a contratação. Registrar fatos separados de interesse hipotético. Enviar três propostas de escopo igual somente com autorização do canal e do preço. Não há envio automático.

O custo direto é a soma das duas rodadas de execução, infraestrutura, incentivo a participantes e trabalho humano. Em Validação, incluir os últimos itens em “Demais custos diretos”. Para uma margem-alvo m, com 0 ≤ m < 1, usar custo direto dividido por (1 − m) como preço de referência. Exemplo meramente ilustrativo com R$ 600 e 40% resulta em R$ 1.000. Registrar o valor efetivo da venda separadamente da referência. Margem direta = (venda − custo direto) ÷ venda. Sem venda, não declarar margem. Pedir validação do preço e dos termos antes de cobrar.

## Relatório de uma página para o parceiro

- **Decisão investigada** e versões comparadas, perfil, tarefa e período.
- **Recomendação** com o próximo teste, grau de cobertura e motivos para não concluir.
- **Até três dificuldades** com etapa, tipo, versão, evidência observável, frequência, gravidade e contraponto do controle.
- **Divergências** entre os resultados sintéticos e os participantes. Informar o que nenhum método encontrou.
- **Ação e reteste** com critério verificável, responsável, versão, resultado e limitações.
- **Economia interna** com custo por achado, margem direta e continuidade. A impressão omite esses campos. Conferir também se os textos livres contêm valores ou dados confidenciais.

Para incluir os resultados das 12 sessões no PDF, abra Validação com pessoas no relatório concluído antes de imprimir. A comparação discrimina sessões válidas, conclusões, bloqueios, falhas técnicas e frequência de cada dificuldade por alternativa. O resultado de compatibilidade pode ser impresso sozinho com a validação fechada.

O piloto pode avançar após autorização do ambiente, verificação independente, definição de orçamento e revisão de privacidade. Para abrir autosserviço, exigir evidência de demanda recorrente, custo sustentável, equipe de suporte, acesso controlado, cobrança homologada, testes de carga e restauração na infraestrutura de destino.
