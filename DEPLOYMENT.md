# Publicação em produção

O frontend continua na Vercel. A API Express é executada como um serviço Node no Railway; as rotas `/api/*` e `/uploads/*` são encaminhadas pela Vercel para esse serviço.

## Railway

1. Crie um serviço a partir do repositório e da branch `main`. O Railway detecta o `Dockerfile`.
2. Crie um volume persistente e monte-o em `/data`.
3. Configure estas variáveis no serviço:

   | Variável | Valor |
   | --- | --- |
   | `NODE_ENV` | `production` |
   | `PACKAGE_ADMIN_USERNAME` | `packageadmin` |
   | `PACKAGE_ADMIN_PASSWORD` | Uma senha forte, definida no painel |
   | `PACKAGE_DATA_DIR` | `/data` |
   | `PACKAGE_UPLOAD_DIR` | `/data/uploads` |

4. Configure o health check como `/healthz` e gere um domínio público.
5. Confirme que `https://<dominio-do-backend>/healthz` retorna `{"status":"ok"}`.

O serviço precisa permanecer com uma instância enquanto as sessões forem mantidas em memória. Os registros e as fotos ficam no volume persistente.

## Vercel

1. Em **Project Settings → Environment Variables**, defina `API_BACKEND_URL` como a origem do domínio Railway, por exemplo `https://<dominio-do-backend>` — sem barra final.
2. Aplique a variável ao ambiente **Production** e faça um novo deploy.
3. Sem uma sessão, `https://packeage-universe.vercel.app/api/auth/session` deve responder `401` com JSON. Um `404` indica que o proxy não foi configurado ou que o deploy ainda não terminou.

O arquivo `.env` local não é enviado para nenhuma plataforma; configure as variáveis diretamente nos painéis dos serviços.
