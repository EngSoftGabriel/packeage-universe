# Publicação em produção

O frontend continua na Vercel. A API Express é executada como um serviço Node no Railway; as rotas `/api/*` e `/uploads/*` são encaminhadas pela Vercel para esse serviço.

## Railway

1. Crie um serviço a partir do repositório e da branch `main`. O Railway detecta o `Dockerfile`.
2. Crie um volume persistente e monte-o em `/data`.
3. Configure estas variáveis no serviço:

   | Variável | Valor |
   | --- | --- |
   | `NODE_ENV` | `production` |
   | `PACKAGE_DATA_DIR` | `/data` |
   | `PACKAGE_UPLOAD_DIR` | `/data/uploads` |

4. Configure o health check como `/healthz` e gere um domínio público.
5. Confirme que `https://<dominio-do-backend>/healthz` retorna `{"status":"ok"}`.

Mantenha uma única instância do serviço para evitar conflitos no armazenamento baseado em arquivos. Os registros e as fotos ficam no volume persistente.

## Vercel

1. Em **Project Settings → Environment Variables**, defina `API_BACKEND_URL` como a origem HTTPS do domínio Railway, por exemplo `https://<dominio-do-backend>` — sem caminho, parâmetros ou barra final.
2. Aplique a variável a cada ambiente Vercel que será usado (**Production**, **Preview** e/ou **Development**) e faça um novo deploy. O build é interrompido com uma mensagem explícita se essa variável estiver ausente ou inválida, evitando publicar uma interface sem API.
3. Confirme que `https://packeage-universe.vercel.app/healthz` retorna `{"status":"ok"}` e que `https://packeage-universe.vercel.app/api/packages` retorna os registros sem exigir uma sessão. Os registros, as operações de edição e exclusão e as fotos ficam públicos.

O arquivo `.env` local não é enviado para nenhuma plataforma; configure as variáveis diretamente nos painéis dos serviços.
