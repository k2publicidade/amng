# Integração 2PP

Contrato oficial consultado em 13/10/2026: [Integração API](https://2pp.online/dashboard/integration).

## Evidência e limites

O adaptador implementa PIX de entrada e saída em BRL, usando `https://webhookxxx.2pp.online`, com `X-API-Key` e `X-API-Secret`. As credenciais fornecidas passaram pela autenticação: uma requisição sem campos de pagamento retornou HTTP 400 `Missing required fields`, enquanto um segredo transcrito incorretamente foi recusado com HTTP 401. Nenhuma cobrança ou transferência foi criada nesse ensaio. O segredo de webhook foi fornecido separadamente pelo proprietário e está somente na configuração privada.

Os testes locais usam provedor simulado, bancos descartáveis e assinaturas de teste. Não comprovam liquidação real, permissões efetivas de saque, saldo no gateway ou entrega de callbacks pela 2PP. O estado `READY` do adaptador indica presença da configuração, não homologação.

## Fluxo

1. Conta autenticada solicita `POST /api/payments/quotes` com `type`, `amountCents` em USD e, para saque, `wallet`. O servidor calcula BRL com inteiros e cria uma cotação privada com validade máxima de cinco minutos.
2. A revisão mostra câmbio, tarifas, débito/crédito em USD e valor líquido em BRL. A política implementada permite repassar ao cliente as tarifas **explicitamente configuradas**. Essa política é uma capacidade de implementação; a definição efetiva e os valores de produção ainda dependem do proprietário.
3. `POST /api/payments` recebe `quoteId`, `idempotencyKey`, `customerDocument` e, para saque, `pixKey`/`pixKeyType`. Não aceita valores financeiros definidos pelo navegador. Valida CPF/CNPJ e chave PIX; protege titularidade local, mas a verificação da conta bancária e KYC depende do provedor.
4. O servidor confirma a reserva de saque no banco antes do envio, persiste a chave idempotente e reivindica a operação uma única vez. A chamada externa acontece fora da transação que o PostgreSQL pode repetir.
5. Depósito usa `POST /api/v1/transactions/pix`. Saque usa `POST /api/v1/withdrawals/pix`. `GET /api/payments` devolve apenas os registros da conta autenticada, com QR/copia e cola enquanto o depósito está pendente. Documento e chave de destino são armazenados com AES-GCM no servidor, nunca no DTO ou auditoria.
6. `/api/payments/2pp/webhook` valida HMAC-SHA256 de `X-Timestamp + '.' + corpo bruto`, compara em tempo constante e aceita janela inferior a cinco minutos. A deduplicação deriva de referência e estado **do corpo assinado**, pois o `X-Event-Id` não participa da assinatura documentada.
7. `COMPLETED` credita depósito ou conclui saque; `FAILED` devolve a reserva uma vez. Valor bruto, tipo de transação e valor líquido precisam coincidir com o snapshot. Tarifas divergentes entram em revisão sem alterar o saldo automaticamente. Eventos fora de ordem não desfazem uma liquidação final.

## Configuração do servidor

Use `.env` no desenvolvimento e variáveis privadas do projeto `amng` na Vercel. Nunca use prefixo `VITE_`, nunca registre valores secretos em logs e nunca envie `.env` ao Git.

| Variável | Finalidade |
| --- | --- |
| `TWO_PP_API_URL` | Origem HTTPS oficial acima |
| `TWO_PP_API_KEY`, `TWO_PP_API_SECRET` | Credenciais do painel |
| `TWO_PP_WEBHOOK_SECRET` | Segredo distinto, gerado no painel pelo proprietário |
| `TWO_PP_WEBHOOK_URL` | `https://americanmining.site/api/payments/2pp/webhook` |
| `TWO_PP_ENABLED` | `false` enquanto liberação e homologação estiverem pendentes |
| `TWO_PP_POLICY_VERSION` | Versão aprovada da política de câmbio/tarifas |
| `TWO_PP_BRL_MICROS_PER_USD` | Taxa fixa temporária: 5.123456 BRL/USD = inteiro 5123456 |
| `TWO_PP_FX_VALID_UNTIL` | Vencimento ISO da taxa; vencida, novas operações ficam bloqueadas |
| `TWO_PP_DEPOSIT_FEE_BPS`, `TWO_PP_DEPOSIT_FEE_CENTS` | Tarifa percentual em bps e parcela fixa em centavos BRL de depósito |
| `TWO_PP_WITHDRAWAL_FEE_BPS`, `TWO_PP_WITHDRAWAL_FEE_CENTS` | Tarifas equivalentes de saque |

Não há tarifa/câmbio padrão: inclusive zero precisa estar configurado. Não se usa USDT/BRL como se fosse USD/BRL. Uma fonte automática de câmbio não foi escolhida pelo proprietário. Comissões, rendimentos e demais produtos reais continuam sujeitos aos seus gates existentes.

Arredondamento: bruto BRL arredondado para cima; percentual de tarifa arredondado para cima; crédito USD líquido de depósito arredondado para baixo. Saque debita exatamente os centavos USD revisados. Cada cotação preserva essa regra e seus valores; alterações posteriores não reescrevem o histórico.

## Respostas incertas e conciliação

A documentação não apresenta idempotência remota nem endpoint autenticado de consulta individual. Não enviar cabeçalhos inventados ou presumir proteção do gateway. A aplicação nunca repete automaticamente o POST, incluindo erros 409/429/500, timeout, resposta inválida ou falha ao persistir o retorno. Erros documentados 400/401/403 são tratados como recusa antes da criação; saque devolve a reserva. Demais falhas mantêm revisão/reserva. Um saque pendente bloqueia novo saque da mesma conta.

Uma queda após a reivindicação deixa `PROCESSING`; uma resposta incerta deixa `REVIEW_REQUIRED`. Preserve os registros e consulte o painel 2PP. Não exclua pagamento nem chave idempotente, não altere referência externa e não crie outro saque para “tentar de novo”. A conciliação administrativa existente não pode marcar um pagamento real como pago/recusado sem evidência autenticada.

Se a referência externa foi persistida, use o reenvio de webhook no painel 2PP para reproduzir a evidência assinada. Webhook que chega antes do vínculo recebe HTTP 503 para reenvio. Se a resposta da criação se perdeu antes de persistir a referência, é necessária conciliação operacional com o provedor e um procedimento verificável de vinculação. Essa recuperação não está automatizada, pois o contrato disponível não oferece consulta autenticada nem referência de cliente.

## Homologação externa necessária

Após aprovar câmbio/tarifas e publicar, realizar depósito pequeno com dados reais do titular; o proprietário efetua o pagamento no banco. Verificar o webhook assinado, crédito único, valor líquido e extrato. Depois, com saldo elegível de origem documentada e saldo disponível na 2PP, realizar saque para chave do titular, verificar recebimento bancário e conclusão única. Não criar saldo fictício em conta real. O teste de recusa deve manter/devolver a reserva conforme evidência autenticada. Capturar referências e valores, nunca segredos ou documentos, no registro de homologação.

Até esses ensaios e decisões, não declarar a operação 100% homologada.
