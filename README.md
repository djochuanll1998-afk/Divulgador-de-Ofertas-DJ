# ML → WhatsApp Affiliate Bot

Divulga produtos de afiliado do Mercado Livre em um grupo do WhatsApp a cada N minutos, com anti-duplicidade, rotação de categorias, copywriting rotativo (templates + LLM opcional), simulação de digitação e jitter.

## Estrutura

```
ml-whatsapp-bot/
├── package.json / tsconfig.json / ecosystem.config.js / .env.example
├── data/
│   ├── products.example.json     # modelo da fila (copie para products.json)
│   └── products.example.csv
├── Dockerfile · docker-compose.yml · fly.toml
└── src/
    ├── index.ts                      # bootstrap + graceful shutdown
    ├── web/      server.ts + public/ (index.html, app.js)   # painel web
    ├── config/   env.ts, logger.ts
    ├── database/ sqlite.ts           # schema, migrations, repositórios
    ├── jobs/     campaign.job.ts     # pipeline, lock, quiet hours, jitter, rotação
    ├── services/ mercadolivre.service.ts, copywriter.service.ts,
    │             whatsapp.service.ts, queue.service.ts
    ├── scripts/  list-groups.ts, ml-auth.ts, queue.ts
    └── utils/    helpers.ts, http.ts  # axios com retry exponencial + 401 refresh
```

## 0. Painel web e execução em nuvem (qualquer navegador)

O bot agora inclui um **painel web** protegido por senha (`WEB_PASSWORD`), acessível de qualquer navegador, inclusive no celular:

- **QR Code do WhatsApp direto no navegador** (nada de terminal/SSH para parear) e botão para reparear;
- escolher o **grupo de destino** numa lista (sem copiar JID);
- **Pausar/retomar**, **enviar um agora**, ver status do último ciclo;
- **Fila**: adicionar produto, colar lista em massa, remover; **prévia** da mensagem sem enviar;
- **Histórico** de envios e **logs** de eventos.

### Rodar localmente com Docker
```bash
cp .env.example .env        # preencha WEB_PASSWORD e as credenciais do Mercado Livre
docker compose up -d --build
# abra http://localhost:3000, entre com a senha, escaneie o QR e escolha o grupo
```

### Nuvem — Fly.io (volume persistente, região São Paulo)
```bash
fly launch --no-deploy --copy-config      # use o fly.toml incluído; troque o nome do app
fly volumes create bot_data --region gru --size 1
fly secrets set WEB_PASSWORD='sua-senha-longa' ML_CLIENT_ID=... ML_CLIENT_SECRET=... ML_REFRESH_TOKEN=... SOURCE_MODE=QUEUE
fly deploy
fly open                                   # painel em https://<app>.fly.dev
```
Railway/Render/VPS: use o `Dockerfile`, defina as mesmas variáveis e **anexe um volume/disco persistente em `/data`** (sem ele a sessão do WhatsApp e o SQLite se perdem a cada deploy). Mantenha **1 única instância**.
Em VPS próprio, coloque um proxy HTTPS (ex.: Caddy: `seudominio.com { reverse_proxy localhost:3000 }`) — o painel usa cookie `Secure` automaticamente atrás de HTTPS.

> Segurança: exponha o painel somente com HTTPS e senha forte. Há bloqueio de 15 min após 5 tentativas erradas por IP, cookie HttpOnly/SameSite=Strict e CSP restritiva.
> Arquivos de deploy (Dockerfile, compose, fly.toml) foram escritos mas **não executados** no ambiente onde o projeto foi gerado; faça o primeiro deploy acompanhando os logs.

## 1. Instalação e build

Requisitos: Node.js 20+ (`node -v`).

```bash
# Ubuntu/Debian — Node 20 e ferramentas de build (necessárias se o better-sqlite3 não achar binário pronto)
curl -fsSL https://deb.nodesource.com/setup_20.x | sudo -E bash -
sudo apt-get install -y nodejs build-essential python3

cd ml-whatsapp-bot
npm install
cp .env.example .env      # edite com seus dados
npm run build
```

## 2. App no Mercado Livre Developers e primeiro refresh_token

1. Acesse https://developers.mercadolivre.com.br/ → **Minhas aplicações** → **Criar nova aplicação**.
2. Preencha nome/descrição. Em **URIs de redirecionamento**, informe uma URL **HTTPS** sua (ex.: `https://seudominio.com/callback`; a página não precisa existir, você só vai copiar o `code` da barra de endereço).
3. Em **Permissões/Escopos**, marque **leitura** e habilite **offline access** (`offline_access`) — sem isso não há `refresh_token`.
4. Copie **App ID** (`ML_CLIENT_ID`) e **Secret Key** (`ML_CLIENT_SECRET`) e preencha também `ML_REDIRECT_URI` (idêntico ao cadastrado).
5. Gere a URL de autorização:
   ```bash
   npm run ml:auth
   ```
   Abra a URL, autorize, e copie o valor de `code=TG-...` da barra de endereço após o redirecionamento.
6. Troque o code pelos tokens (o code expira rápido e vale uma vez):
   ```bash
   npm run ml:auth -- TG-xxxxxxxxxxxxxxxx
   ```
7. Cole `ML_REFRESH_TOKEN` (e opcionalmente `ML_ACCESS_TOKEN`) no `.env`.

O bot renova o `access_token` sozinho (proativamente e em qualquer 401) e **grava o par de tokens novo no SQLite**, pois o refresh_token do ML é de uso único. Se você colocar um refresh_token novo no `.env`, ele passa a valer no próximo boot.

## 3. Conectar o WhatsApp e capturar o WHATSAPP_GROUP_ID

```bash
npm run list-groups
```

1. Um QR Code aparece no terminal. No celular: **WhatsApp → Aparelhos conectados → Conectar um aparelho**.
2. O script lista `Nome` e `JID` de todos os grupos. Copie o JID (`1203630...@g.us`) para `WHATSAPP_GROUP_ID` no `.env`.
3. A sessão fica salva em `auth_info_baileys/` — o QR só é pedido uma vez.

> Nunca rode `list-groups` e o bot ao mesmo tempo (a mesma sessão não pode ter dois processos). Com PM2: `pm2 stop ml-whatsapp-bot` antes.
> Se a sessão for deslogada pelo celular, apague `auth_info_baileys/` e repita o pareamento.

## 4. Alimentando a fila (SOURCE_MODE=QUEUE)

Gere seus links `meli.la` no painel de afiliados do Mercado Livre e informe, para cada um, o ID do anúncio ou a URL original. O bot busca título, preços, desconto, frete e imagem atualizados pela API e **mantém seu link intacto**.

**Opção A — arquivo (importado a cada boot, upsert por item_id):**
`data/products.json`
```json
[
  { "affiliate_link": "https://meli.la/1AbCdEf", "item_id": "MLB1234567890", "category": "audio" },
  { "affiliate_link": "https://meli.la/2GhIjKl", "url": "https://produto.mercadolivre.com.br/MLB-987654321-fone-xyz-_JM", "category": "casa" }
]
```
Também aceita CSV (`affiliate_link,item_id,url,category`) — veja `data/products.example.csv` e ajuste `QUEUE_FILE`.

**Opção B — linha de comando (funciona com o bot rodando):**
```bash
npm run queue -- add https://meli.la/1AbCdEf MLB1234567890 audio
npm run queue -- add https://meli.la/2GhIjKl "https://produto.mercadolivre.com.br/MLB-987654321-xyz-_JM" casa
npm run queue -- import ./data/products.json
npm run queue -- list
npm run queue -- remove MLB1234567890
```

Observações:
- Cada `category` vira um item da rotação circular (nunca duas seguidas da mesma, quando há 2+).
- URLs de catálogo (`/p/MLB123...`) são resolvidas para o anúncio vencedor via API.
- Itens que retornam 404/inativos/sem estoque 3 vezes seguidas são desativados automaticamente.
- Quando todos os itens estão em cooldown, o bot recicla os enviados há mais tempo (`ALLOW_RECYCLE_OLDEST`).

## 5. Rodando

```bash
npm run build
npm start             # produção (compilado)
npm run dev           # desenvolvimento (tsx, sem build)
```

Dica: use `RUN_ON_START=true` no primeiro teste para não esperar o intervalo (a janela de horário continua valendo — ajuste `START_HOUR`/`END_HOUR` se estiver testando fora dela).

## 6. 24/7 em VPS Linux com PM2

```bash
sudo npm install -g pm2
cd /caminho/ml-whatsapp-bot
npm ci && npm run build

pm2 start ecosystem.config.js     # ou: pm2 start dist/index.js --name ml-whatsapp-bot
pm2 save
pm2 startup                       # execute o comando sudo que ele imprimir
pm2 logs ml-whatsapp-bot          # acompanhar
pm2 status
```

Atualizar o código: `git pull && npm ci && npm run build && pm2 restart ml-whatsapp-bot`.
Parar com segurança: `pm2 stop ml-whatsapp-bot` (SIGINT/SIGTERM fecham SQLite e socket corretamente).
Logs com rotação: `pm2 install pm2-logrotate`.
Backup: copie `data/bot.db` e `auth_info_baileys/`.

## Avisos importantes

- **Risco de banimento:** Baileys é uma biblioteca **não oficial**. Jitter, presença "digitando" e intervalo de 10 min reduzem o risco, mas não o eliminam. Use um número secundário/dedicado ao bot e evite volume alto.
- **Comissão de afiliado:** apenas links gerados/aceitos pelo programa de afiliados do ML rastreiam comissão. No modo `API`, o link é `permalink + parâmetros` definidos no `.env`; confirme no seu painel de afiliados quais parâmetros são válidos. O modo `QUEUE` com `meli.la` é o caminho mais seguro.
- **API do ML:** políticas de acesso (ex.: exigência de token nas buscas, 403 em certos endpoints) mudam com o tempo. Se `/sites/MLB/search` retornar 403 para seu app, use o modo `QUEUE` (que usa só `/items/{id}`).
- **Preços exibidos** vêm da API no momento do envio; podem divergir da página por cupons/condições do vendedor.
