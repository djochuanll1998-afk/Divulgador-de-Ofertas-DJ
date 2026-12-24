import 'dotenv/config';
import express from 'express';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import axios from 'axios';
import cron from 'node-cron';
import Database from 'better-sqlite3';
import pino from 'pino';
import QRCode from 'qrcode';
import { importQueueFile } from './queue-import';
import makeWASocket, { DisconnectReason, useMultiFileAuthState, fetchLatestBaileysVersion } from '@whiskeysockets/baileys';

const log = pino({ level: process.env.LOG_LEVEL || 'info' });
const PORT = Number(process.env.PORT || 3000);
const WEB_PASSWORD = process.env.WEB_PASSWORD || '';
const DATA_DIR = process.env.DB_PATH ? path.dirname(process.env.DB_PATH) : (process.env.NODE_ENV === 'production' ? '/data' : './data');
const DB_PATH = process.env.DB_PATH || path.join(DATA_DIR, 'bot.db');
const AUTH_DIR = process.env.AUTH_DIR || path.join(DATA_DIR, 'auth_info_baileys');
const TZ = process.env.TIMEZONE || 'America/Sao_Paulo';
const INTERVAL_MINUTES = Math.max(1, Number(process.env.INTERVAL_MINUTES || 10));
const START_HOUR = Number(process.env.START_HOUR || 8);
const END_HOUR = Number(process.env.END_HOUR || 22);
const COOLDOWN_DAYS = Math.max(0, Number(process.env.COOLDOWN_DAYS || 7));
const JITTER_MIN = Math.max(0, Number(process.env.JITTER_MIN_SECONDS || 15));
const JITTER_MAX = Math.max(JITTER_MIN, Number(process.env.JITTER_MAX_SECONDS || 90));
if (WEB_PASSWORD.length < 8) throw new Error('WEB_PASSWORD deve ter pelo menos 8 caracteres.');
fs.mkdirSync(path.dirname(DB_PATH), { recursive: true });
fs.mkdirSync(AUTH_DIR, { recursive: true });

const db = new Database(DB_PATH);
db.pragma('journal_mode = WAL');
db.exec(`
CREATE TABLE IF NOT EXISTS products (
 id INTEGER PRIMARY KEY AUTOINCREMENT, item_id TEXT NOT NULL UNIQUE, affiliate_link TEXT NOT NULL,
 category TEXT NOT NULL DEFAULT 'geral', active INTEGER NOT NULL DEFAULT 1, created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE IF NOT EXISTS agents (
 id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL, group_jid TEXT NOT NULL UNIQUE,
 enabled INTEGER NOT NULL DEFAULT 1, created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE IF NOT EXISTS sends (
 id INTEGER PRIMARY KEY AUTOINCREMENT, agent_id INTEGER, item_id TEXT NOT NULL, title TEXT NOT NULL,
 price REAL, affiliate_link TEXT NOT NULL, message TEXT NOT NULL, status TEXT NOT NULL,
 sent_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS web_sessions (token_hash TEXT PRIMARY KEY, expires_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS login_attempts (ip TEXT PRIMARY KEY, failures INTEGER NOT NULL, blocked_until INTEGER NOT NULL DEFAULT 0);
CREATE TABLE IF NOT EXISTS oauth_states (state TEXT PRIMARY KEY, expires_at INTEGER NOT NULL, code_verifier TEXT);
CREATE TABLE IF NOT EXISTS logs (id INTEGER PRIMARY KEY AUTOINCREMENT, level TEXT NOT NULL, message TEXT NOT NULL, created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP);
`);
try { db.exec('ALTER TABLE oauth_states ADD COLUMN code_verifier TEXT'); } catch (error) { if (!String(error).includes('duplicate column')) throw error; }
const writeLog = (level: string, message: string) => {
 db.prepare('INSERT INTO logs(level,message) VALUES(?,?)').run(level, message);
 (log as any)[level]?.(message);
};
const setting = (key: string, fallback = ''): string => (db.prepare('SELECT value FROM settings WHERE key=?').get(key) as any)?.value ?? fallback;
const setSetting = (key: string, value: string) => db.prepare('INSERT INTO settings(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value').run(key,value);
try { importQueueFile(db, process.env.QUEUE_FILE || './data/products.json', writeLog); } catch (e) { writeLog('error', `Falha ao importar fila: ${String(e)}`); }

let sock: any = null;
let waStatus = 'disconnected';
let qrDataUrl = '';
let reconnectTimer: NodeJS.Timeout | null = null;
let isRunning = false;
let stopped = false;
let lastCycle = '';

const app = express();
app.set('trust proxy', 1);
app.use(express.json({ limit: '1mb' }));
app.use((req,res,next) => {
 res.setHeader('X-Content-Type-Options','nosniff');
 res.setHeader('X-Frame-Options','DENY');
 res.setHeader('Referrer-Policy','same-origin');
 res.setHeader('Content-Security-Policy',"default-src 'self'; img-src 'self' data: https:; style-src 'self' 'unsafe-inline'; script-src 'self' 'unsafe-inline'; base-uri 'self'; frame-ancestors 'none'; form-action 'self'");
 const sid = req.headers.cookie?.split(';').map(v=>v.trim()).find(v=>v.startsWith('sid='))?.slice(4);
 if (sid && /^[a-f0-9]{64}$/i.test(sid)) {
  const tokenHash = crypto.createHash('sha256').update(sid).digest('hex');
  const session = db.prepare('SELECT 1 FROM web_sessions WHERE token_hash=? AND expires_at>?').get(tokenHash,Date.now());
  if (session) (req as any).authed = true;
  else db.prepare('DELETE FROM web_sessions WHERE token_hash=?').run(tokenHash);
 }
 if (req.path === '/healthz') return next();
 if (req.path === '/login' || req.path === '/api/login' || req.path === '/oauth/callback') return next();
 if (!(req as any).authed) return req.path.startsWith('/api/') ? res.status(401).json({error:'Não autenticado'}) : res.redirect('/login');
 next();
});
const page = (login = false) => `<!doctype html><html lang="pt-br"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Divulgador de Ofertas</title><style>
:root{font-family:Inter,system-ui,Arial;color:#eaf0ff;background:#0c1220}*{box-sizing:border-box}body{margin:0}.wrap{max-width:1100px;margin:auto;padding:28px}h1{margin:0 0 8px;font-size:28px}.muted{color:#9ba9c4}.card{background:#151f33;border:1px solid #263652;border-radius:14px;padding:18px;margin:14px 0}.grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(220px,1fr));gap:12px}.stat{font-size:26px;font-weight:700}input,button{font:inherit;border-radius:9px;padding:11px;border:1px solid #344664;background:#0e1728;color:#fff;width:100%;margin:5px 0}button{background:#3569e8;border:0;cursor:pointer;font-weight:650}button.alt{background:#34445f}button.danger{background:#a33d52}.row{display:flex;gap:8px;align-items:center}.row>*{flex:1}table{width:100%;border-collapse:collapse}td,th{text-align:left;padding:9px;border-bottom:1px solid #293851;font-size:14px}img.qr{width:220px;background:white;padding:8px;border-radius:8px}.pill{display:inline-block;padding:4px 9px;border-radius:20px;background:#263b5e;color:#a9c7ff}.hidden{display:none}small{color:#9ba9c4}a{color:#91b7ff}@media(max-width:600px){.wrap{padding:16px}.row{display:block}}
</style><body><main class="wrap">${login ? `<div class="card" style="max-width:420px;margin:10vh auto"><h1>Divulgador de Ofertas</h1><p class="muted">Acesse seu painel privado.</p><form id="login"><input type="password" name="password" placeholder="Senha do painel" required><button>Entrar</button><p id="err" class="muted"></p></form></div><script>document.querySelector('#login').onsubmit=async e=>{e.preventDefault();let r=await fetch('/api/login',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({password:e.target.password.value})});if(r.ok)location.href='/';else document.querySelector('#err').textContent='Senha inválida.'}</script>` : `
<header class="row"><div><h1>Divulgador de Ofertas</h1><div class="muted">Mercado Livre → WhatsApp • Painel de automação</div></div><button class="alt" style="max-width:120px" onclick="fetch('/api/logout',{method:'POST'}).then(()=>location.href='/login')">Sair</button></header>
<section class="card"><h2>Mercado Livre</h2><p class="muted">Autorize sua conta para consultar preços e disponibilidade dos anúncios.</p><div id="mlStatus" class="muted">Verificando conexão...</div><button class="alt" onclick="authorizeMl()">Conectar / reconectar conta Mercado Livre</button></section>
<section class="card"><h2>Pesquisar produtos</h2><p class="muted">Pesquise anúncios no Mercado Livre e selecione um ID MLB para preencher o cadastro. O link de afiliado meli.la deve ser gerado na sua conta de afiliados e colado no formulário abaixo.</p><form id="searchForm"><input name="q" placeholder="Ex.: fone bluetooth, air fryer..." required><button>Buscar produtos</button></form><div id="searchNotice" class="muted"></div><div id="searchResults"></div></section>
<div class="grid"><section class="card"><small>WhatsApp</small><div id="wa" class="stat">Conectando…</div><div id="qrbox"></div><button class="alt" onclick="load()">Atualizar conexão</button></section><section class="card"><small>Produtos na fila</small><div id="count" class="stat">—</div><small>Links ativos cadastrados</small></section><section class="card"><small>Envios realizados</small><div id="sent" class="stat">—</div><small>Histórico total</small></section><section class="card"><small>Automação</small><div id="paused" class="stat">—</div><button onclick="togglePause()">Pausar / retomar</button><button class="alt" onclick="sendNow()">Executar ciclo agora</button></section></div>
<section class="card"><h2>Adicionar link de afiliado</h2><form id="add"><input name="link" placeholder="https://meli.la/seu-link-de-afiliado" required><div class="row"><input name="item" placeholder="ID do anúncio (MLB...)" required><input name="category" placeholder="Categoria (ex.: tecnologia)"></div><button>Adicionar à fila</button></form><p id="notice" class="muted"></p></section>
<section class="card"><h2>Agentes e grupos</h2><p class="muted">Carregue os grupos aos quais este WhatsApp está conectado e escolha o destino.</p><button type="button" class="alt" onclick="loadGroups()">Carregar grupos do WhatsApp</button><form id="agent"><div class="row"><input name="name" placeholder="Nome do agente" required><select name="jid" id="groupSelect" required><option value="">Selecione um grupo</option></select></div><button>Cadastrar agente</button></form><div id="groupNotice" class="muted"></div><div id="agents"></div></section>
<section class="card"><h2>Produtos cadastrados</h2><div id="products"></div></section>
<section class="card"><h2>Histórico recente</h2><div id="history"></div></section><section class="card"><h2>Logs</h2><div id="logs"></div></section>
<script>
async function api(url,opts){let r=await fetch('/api'+url,{headers:{'content-type':'application/json'},...opts});if(r.status===401){location.href='/login';throw Error('Sessão expirada')}let j=await r.json();if(!r.ok)throw Error(j.error||'Falha');return j}
function table(items,cols){if(!items.length)return '<p class="muted">Nenhum registro ainda.</p>';return '<div style="overflow:auto"><table><thead><tr>'+cols.map(c=>'<th>'+c[0]+'</th>').join('')+'</tr></thead><tbody>'+items.map(x=>'<tr>'+cols.map(c=>'<td>'+String(x[c[1]]??'').replaceAll('&','&amp;').replaceAll('<','&lt;')+'</td>').join('')+'</tr>').join('')+'</tbody></table></div>'}
function safe(v){return String(v??'').replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;').replaceAll("'","&#39;")}
function renderProducts(items){if(!items.length)return '<p class="muted">Nenhum registro ainda.</p>';return '<div style="overflow:auto"><table><thead><tr><th>Anúncio</th><th>Categoria</th><th>Link de afiliado</th><th>Ativo</th><th>Ação</th></tr></thead><tbody>'+items.map(x=>'<tr><td>'+safe(x.item_id)+'</td><td>'+safe(x.category)+'</td><td>'+safe(x.affiliate_link)+'</td><td>'+safe(x.active)+'</td><td><button class="alt" onclick="deleteProduct('+Number(x.id)+')">Desativar</button></td></tr>').join('')+'</tbody></table></div>'}
function renderAgents(items){if(!items.length)return '<p class="muted">Nenhum grupo cadastrado.</p>';return '<div style="overflow:auto"><table><thead><tr><th>Agente</th><th>Grupo JID</th><th>Ativo</th><th>Ação</th></tr></thead><tbody>'+items.map(x=>'<tr><td>'+safe(x.name)+'</td><td>'+safe(x.group_jid)+'</td><td>'+safe(x.enabled)+'</td><td><button class="alt" onclick="toggleAgent('+Number(x.id)+')">'+(x.enabled?'Desativar':'Ativar')+'</button></td></tr>').join('')+'</tbody></table></div>'}
async function deleteProduct(id){if(!confirm('Desativar este produto?'))return;try{await api('/products/'+id,{method:'DELETE'});load()}catch(e){alert(e.message)}}
async function toggleAgent(id){try{await api('/agents/'+id+'/toggle',{method:'POST'});load()}catch(e){alert(e.message)}}
async function load(){try{let s=await api('/status');document.querySelector('#mlStatus').textContent=s.mercadoLivre?'Conta Mercado Livre autorizada.':'Conta Mercado Livre não conectada.';document.querySelector('#wa').textContent=s.whatsapp;document.querySelector('#qrbox').innerHTML=s.qr?'<img class="qr" src="'+s.qr+'"><p class="muted">Leia o QR em WhatsApp → Aparelhos conectados.</p>':'';document.querySelector('#count').textContent=s.products;document.querySelector('#sent').textContent=s.sent;document.querySelector('#paused').textContent=s.paused?'PAUSADO':'ATIVO';let a=await api('/agents');document.querySelector('#agents').innerHTML=renderAgents(a);let p=await api('/products');document.querySelector('#products').innerHTML=renderProducts(p);let h=await api('/history');document.querySelector('#history').innerHTML=table(h,[['Produto','title'],['Preço','price'],['Status','status'],['Data','sent_at']]);let l=await api('/logs');document.querySelector('#logs').innerHTML=table(l,[['Nível','level'],['Mensagem','message'],['Data','created_at']]);}catch(e){document.querySelector('#notice').textContent=e.message}}
function renderSearchResults(items){if(!items.length)return '<p class="muted">Nenhum anúncio encontrado.</p>';return '<div style="overflow:auto"><table><thead><tr><th>Produto</th><th>Preço</th><th>Frete grátis</th><th>Ação</th></tr></thead><tbody>'+items.map(x=>'<tr><td>'+safe(x.title)+'<br><small>'+safe(x.item_id)+'</small></td><td>'+Number(x.price||0).toLocaleString('pt-BR',{style:'currency',currency:'BRL'})+'</td><td>'+(x.free_shipping?'Sim':'Não')+'</td><td><button class="alt" onclick="chooseSearchProduct(\''+safe(x.item_id)+'\')">Usar ID</button></td></tr>').join('')+'</tbody></table></div>'}
function chooseSearchProduct(id){document.querySelector('#add [name=item]').value=id;document.querySelector('#notice').textContent='ID preenchido. Gere seu link meli.la no programa de afiliados e cole no campo de link.';document.querySelector('#add').scrollIntoView({behavior:'smooth'})}
document.querySelector('#searchForm').onsubmit=async e=>{e.preventDefault();const q=new FormData(e.target).get('q');document.querySelector('#searchNotice').textContent='Pesquisando...';try{const results=await api('/search?q='+encodeURIComponent(q));document.querySelector('#searchResults').innerHTML=renderSearchResults(results);document.querySelector('#searchNotice').textContent=results.length+' anúncio(s) encontrado(s).'}catch(error){document.querySelector('#searchNotice').textContent=error.message}};
document.querySelector('#add').onsubmit=async e=>{e.preventDefault();let f=new FormData(e.target);try{await api('/products',{method:'POST',body:JSON.stringify({link:f.get('link'),item_id:f.get('item'),category:f.get('category')||'geral'})});e.target.reset();document.querySelector('#notice').textContent='Produto adicionado.';load()}catch(x){document.querySelector('#notice').textContent=x.message}};
document.querySelector('#agent').onsubmit=async e=>{e.preventDefault();let f=new FormData(e.target);try{await api('/agents',{method:'POST',body:JSON.stringify({name:f.get('name'),group_jid:f.get('jid')})});e.target.reset();load()}catch(x){alert(x.message)}};
async function authorizeMl(){try{const result=await api('/ml/authorize');location.href=result.url}catch(e){alert(e.message)}}
async function loadGroups(){const note=document.querySelector('#groupNotice');const select=document.querySelector('#groupSelect');note.textContent='Carregando grupos...';try{const groups=await api('/groups');select.innerHTML='<option value="">Selecione um grupo</option>';for(const g of groups){const option=document.createElement('option');option.value=g.jid;option.textContent=g.name+' ('+g.jid+')';select.appendChild(option)}note.textContent=groups.length+' grupo(s) encontrado(s).'}catch(e){note.textContent=e.message}}
async function togglePause(){let s=await api('/status');await api('/pause',{method:'POST',body:JSON.stringify({paused:!s.paused})});load()}
async function sendNow(){try{await api('/send-now',{method:'POST'});alert('Ciclo iniciado. Consulte o histórico e os logs.');setTimeout(load,3000)}catch(e){alert(e.message)}}
load();setInterval(load,10000);
</script>`}</main></body></html>`;
app.get('/login', (_req,res)=>res.send(page(true)));
app.get('/', (_req,res)=>res.send(page(false)));
app.post('/api/login',(req,res)=>{
 const ip=String(req.ip||req.socket.remoteAddress||'unknown').slice(0,100);
 const attempt=db.prepare('SELECT failures,blocked_until FROM login_attempts WHERE ip=?').get(ip) as any;
 if(attempt?.blocked_until>Date.now()) return res.status(429).json({error:'Muitas tentativas. Tente novamente em 15 minutos.'});
 const supplied=String(req.body?.password||'');
 const suppliedBuffer=Buffer.from(supplied), expectedBuffer=Buffer.from(WEB_PASSWORD);
 const valid=suppliedBuffer.length===expectedBuffer.length && crypto.timingSafeEqual(suppliedBuffer,expectedBuffer);
 if(!valid){
  const failures=Number(attempt?.failures||0)+1;
  const blockedUntil=failures>=5?Date.now()+15*60*1000:0;
  db.prepare('INSERT INTO login_attempts(ip,failures,blocked_until) VALUES(?,?,?) ON CONFLICT(ip) DO UPDATE SET failures=excluded.failures,blocked_until=excluded.blocked_until').run(ip,failures,blockedUntil);
  return res.status(blockedUntil?429:401).json({error:blockedUntil?'Muitas tentativas. Tente novamente em 15 minutos.':'Senha inválida.'});
 }
 db.prepare('DELETE FROM login_attempts WHERE ip=?').run(ip);
 const sid=crypto.randomBytes(32).toString('hex');
 const expiresAt=Date.now()+12*60*60*1000;
 db.prepare('INSERT INTO web_sessions(token_hash,expires_at) VALUES(?,?)').run(crypto.createHash('sha256').update(sid).digest('hex'),expiresAt);
 db.prepare('DELETE FROM web_sessions WHERE expires_at<=?').run(Date.now());
 res.setHeader('Set-Cookie','sid='+sid+'; HttpOnly; SameSite=Lax; Path=/; Max-Age=43200'+((req.secure || process.env.NODE_ENV==='production')?'; Secure':''));
 res.json({ok:true});
});
app.post('/api/logout',(req,res)=>{
 const sid=req.headers.cookie?.split(';').map(v=>v.trim()).find(v=>v.startsWith('sid='))?.slice(4);
 if(sid&&/^[a-f0-9]{64}$/i.test(sid)) db.prepare('DELETE FROM web_sessions WHERE token_hash=?').run(crypto.createHash('sha256').update(sid).digest('hex'));
 res.setHeader('Set-Cookie','sid=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0'+((req.secure || process.env.NODE_ENV==='production')?'; Secure':''));
 res.json({ok:true});
});
app.get('/api/ml/authorize',(_req,res)=>{
 const clientId=process.env.ML_CLIENT_ID||'',redirectUri=process.env.ML_REDIRECT_URI||'';
 if(!clientId||!process.env.ML_CLIENT_SECRET||!redirectUri)return res.status(400).json({error:'Configure ML_CLIENT_ID, ML_CLIENT_SECRET e ML_REDIRECT_URI no .env.'});
 let state=crypto.randomBytes(24).toString('hex');
 const usePkce=String(process.env.ML_PKCE_ENABLED||'false').toLowerCase()==='true';
 const verifier=usePkce?crypto.randomBytes(48).toString('base64url'):'';
 const challenge=usePkce?crypto.createHash('sha256').update(verifier).digest('base64url'):'';
 db.prepare('INSERT INTO oauth_states(state,expires_at,code_verifier) VALUES(?,?,?)').run(state,Date.now()+10*60*1000,verifier||null);
 db.prepare('DELETE FROM oauth_states WHERE expires_at<=?').run(Date.now());
 const url=new URL('https://auth.mercadolivre.com.br/authorization');
 url.searchParams.set('response_type','code');url.searchParams.set('client_id',clientId);url.searchParams.set('redirect_uri',redirectUri);url.searchParams.set('state',state);
 if(usePkce){url.searchParams.set('code_challenge',challenge);url.searchParams.set('code_challenge_method','S256');}
 res.json({url:url.toString(),pkce:usePkce});
});
app.get('/oauth/callback',async(req,res)=>{
 const code=String(req.query.code||''),state=String(req.query.state||'');
 const authorization=db.prepare('SELECT code_verifier FROM oauth_states WHERE state=? AND expires_at>?').get(state,Date.now()) as any;
 db.prepare('DELETE FROM oauth_states WHERE state=?').run(state);
 if(!code||!authorization)return res.status(400).send('Autorização inválida ou expirada. Volte ao painel e tente novamente.');
 try{
  const tokenParams=new URLSearchParams({grant_type:'authorization_code',client_id:process.env.ML_CLIENT_ID||'',client_secret:process.env.ML_CLIENT_SECRET||'',code,redirect_uri:process.env.ML_REDIRECT_URI||''});
  if(authorization.code_verifier)tokenParams.set('code_verifier',authorization.code_verifier);
  const response=await axios.post('https://api.mercadolibre.com/oauth/token',tokenParams,{headers:{'content-type':'application/x-www-form-urlencoded'},timeout:20000});
  setSetting('ml_access_token',response.data.access_token);setSetting('ml_refresh_token',response.data.refresh_token);setSetting('ml_token_expires',String(Date.now()+Number(response.data.expires_in||21600)*1000));
  writeLog('info','Conta do Mercado Livre autorizada e tokens salvos com segurança no banco local.');
  res.redirect('/');
 }catch(error){const detail=axios.isAxiosError(error)?JSON.stringify(error.response?.data||error.message):String(error);writeLog('error','Falha na troca do código OAuth do Mercado Livre: '+detail);res.status(400).send('O Mercado Livre retornou o código à aplicação, mas a troca por token falhou. Abra Logs no painel para consultar o código de erro (sem expor credenciais).');}
});
app.get('/healthz',(_req,res)=>res.json({ok:true,whatsapp:waStatus}));
app.get('/api/search',async(req,res)=>{
 const query=String(req.query.q||'').trim().slice(0,120);
 if(query.length<2)return res.status(400).json({error:'Digite ao menos 2 caracteres para pesquisar.'});
 try{
  const token=await getAccessToken();
  const response=await axios.get('https://api.mercadolibre.com/sites/MLB/search',{params:{q:query,limit:20},headers:token?{Authorization:'Bearer '+token}:{},timeout:15000});
  const results=(response.data?.results||[]).map((item:any)=>({item_id:item.id,title:item.title,price:item.price,original_price:item.original_price,thumbnail:item.thumbnail,permalink:item.permalink,free_shipping:Boolean(item.shipping?.free_shipping)}));
  res.json(results);
 }catch(error){const detail=axios.isAxiosError(error)?String(error.response?.status||error.code||error.message):String(error);res.status(502).json({error:'Falha na pesquisa do Mercado Livre ('+detail+').'});}
});
app.get('/api/status',(_req,res)=>{const token=setting('ml_access_token'),refresh=setting('ml_refresh_token');const tokenValid=Boolean(token&&Number(setting('ml_token_expires','0'))>Date.now());res.json({whatsapp:waStatus,qr:qrDataUrl,mercadoLivre:Boolean(refresh||tokenValid||process.env.ML_REFRESH_TOKEN||process.env.ML_ACCESS_TOKEN),products:(db.prepare('SELECT COUNT(*) n FROM products WHERE active=1').get() as any).n,sent:(db.prepare('SELECT COUNT(*) n FROM sends WHERE status=?').get('sent') as any).n,paused:setting('paused','false')==='true',lastCycle});});
app.get('/api/products',(_req,res)=>res.json(db.prepare('SELECT * FROM products ORDER BY id DESC').all()));
app.post('/api/products',(req,res)=>{
 const item_id=String(req.body?.item_id||'').toUpperCase().replace(/[^A-Z0-9]/g,'');
 const link=String(req.body?.link||'').trim();const category=String(req.body?.category||'geral').trim().slice(0,80);
 if(!/^MLB\d{6,}$/.test(item_id)||!/^https:\/\/(meli\.la|mercadolivre\.com\.br|produto\.mercadolivre\.com\.br)\//i.test(link))return res.status(400).json({error:'Informe um ID MLB válido e um link https do Mercado Livre/meli.la.'});
 try{db.prepare('INSERT INTO products(item_id,affiliate_link,category) VALUES(?,?,?)').run(item_id,link,category);writeLog('info',`Produto ${item_id} adicionado à fila.`);res.json({ok:true})}catch{res.status(409).json({error:'Este anúncio já está cadastrado.'})}
});
app.delete('/api/products/:id',(req,res)=>{db.prepare('UPDATE products SET active=0 WHERE id=?').run(Number(req.params.id));res.json({ok:true})});
app.get('/api/agents',(_req,res)=>res.json(db.prepare('SELECT * FROM agents ORDER BY id DESC').all()));
app.get('/api/groups',async(_req,res)=>{try{if(!sock||waStatus!=='conectado')return res.status(503).json({error:'WhatsApp desconectado'});const groups=await sock.groupFetchAllParticipating();res.json(Object.entries(groups).map(([jid,g]:any)=>({jid,name:g.subject||jid})));}catch(e){res.status(500).json({error:String(e)});}});
app.post('/api/agents',(req,res)=>{const name=String(req.body?.name||'').trim().slice(0,80),jid=String(req.body?.group_jid||'').trim();if(!name||!/^\d{5,30}@g\.us$/.test(jid))return res.status(400).json({error:'Nome ou JID de grupo inválido.'});try{db.prepare('INSERT INTO agents(name,group_jid) VALUES(?,?)').run(name,jid);res.json({ok:true})}catch{res.status(409).json({error:'Grupo já cadastrado.'})}});
app.post('/api/agents/:id/toggle',(req,res)=>{db.prepare('UPDATE agents SET enabled=1-enabled WHERE id=?').run(Number(req.params.id));res.json({ok:true})});
app.get('/api/history',(_req,res)=>res.json(db.prepare('SELECT * FROM sends ORDER BY id DESC LIMIT 50').all()));
app.get('/api/logs',(_req,res)=>res.json(db.prepare('SELECT * FROM logs ORDER BY id DESC LIMIT 50').all()));
app.post('/api/pause',(req,res)=>{setSetting('paused',String(Boolean(req.body?.paused)));writeLog('info',Boolean(req.body?.paused)?'Automação pausada.':'Automação retomada.');res.json({ok:true})});
app.post('/api/send-now',(_req,res)=>{if(isRunning)return res.status(409).json({error:'Já existe um ciclo em execução.'});void runCampaign();res.json({ok:true})});

async function connectWhatsApp():Promise<void>{
 if(stopped)return;
 try{
  const {state,saveCreds}=await useMultiFileAuthState(AUTH_DIR);
  const {version}=await fetchLatestBaileysVersion();
  sock=makeWASocket({version,auth:state,logger:pino({level:'silent'}) as any,browser:['Ofertas DJ','Chrome','1.0.0'],markOnlineOnConnect:false,syncFullHistory:false});
  sock.ev.on('creds.update',saveCreds);
  sock.ev.on('connection.update',async(update:any)=>{
   const {connection,qr,lastDisconnect}=update;
   if(qr){qrDataUrl=await QRCode.toDataURL(qr);waStatus='aguardando QR';writeLog('info','QR Code disponível no painel web.');}
   if(connection==='open'){waStatus='conectado';qrDataUrl='';writeLog('info','WhatsApp conectado.');}
   if(connection==='close'){
    waStatus='desconectado';const code=(lastDisconnect?.error as any)?.output?.statusCode;
    if(code===DisconnectReason.loggedOut){writeLog('error','WhatsApp desconectado: sessão encerrada. Remova a sessão e pareie novamente.');return;}
    if(!stopped&&!reconnectTimer){reconnectTimer=setTimeout(()=>{reconnectTimer=null;void connectWhatsApp()},Math.min(60000,5000+Math.random()*10000));}
   }
  });
 }catch(e){waStatus='erro de conexão';writeLog('error',`Falha ao iniciar WhatsApp: ${String(e)}`);if(!stopped&&!reconnectTimer)reconnectTimer=setTimeout(()=>{reconnectTimer=null;void connectWhatsApp()},15000);}
}
async function getAccessToken():Promise<string>{
 const saved=db.prepare("SELECT value FROM settings WHERE key='ml_access_token'").get() as any;
 const refresh=db.prepare("SELECT value FROM settings WHERE key='ml_refresh_token'").get() as any;
 if(saved?.value && Number(setting('ml_token_expires','0'))>Date.now()+60000)return saved.value;
 const refreshToken=refresh?.value||process.env.ML_REFRESH_TOKEN||'';
 if(!refreshToken)return process.env.ML_ACCESS_TOKEN||'';
 if(!process.env.ML_CLIENT_ID||!process.env.ML_CLIENT_SECRET)throw new Error('Configure ML_CLIENT_ID e ML_CLIENT_SECRET.');
 const r=await axios.post('https://api.mercadolibre.com/oauth/token',new URLSearchParams({grant_type:'refresh_token',client_id:process.env.ML_CLIENT_ID,client_secret:process.env.ML_CLIENT_SECRET,refresh_token:refreshToken}),{headers:{'content-type':'application/x-www-form-urlencoded'},timeout:15000});
 setSetting('ml_access_token',r.data.access_token);setSetting('ml_refresh_token',r.data.refresh_token);setSetting('ml_token_expires',String(Date.now()+Number(r.data.expires_in||21600)*1000));return r.data.access_token;
}
const templates=['🔥 Oferta que vale a pena conferir!','⚡ Preço especial encontrado!','🛒 Olha essa oportunidade!','💥 Achado do dia para aproveitar!','✨ Um bom negócio passando por aqui!','🚀 Oferta selecionada para você!','👀 Dá uma olhada nesse preço!','🏷️ Produto em destaque!'];
async function generateSlogan(title:string):Promise<string>{
 const provider=(process.env.LLM_PROVIDER||'anthropic').toLowerCase();
 const timeout=Math.max(1000,Number(process.env.LLM_TIMEOUT_MS||12000));
 try{
  if(provider==='openai'&&process.env.OPENAI_API_KEY){
   const response=await axios.post('https://api.openai.com/v1/chat/completions',{model:process.env.OPENAI_MODEL||'gpt-4o-mini',messages:[{role:'system',content:'Crie uma única chamada curta e honesta em português brasileiro para divulgar um produto em grupo de WhatsApp. Não invente preço, desconto, estoque, urgência, frete ou características. Não use markdown nem hashtags. Máximo de 90 caracteres.'},{role:'user',content:'Produto: '+title}],max_completion_tokens:60,store:false},{headers:{Authorization:'Bearer '+process.env.OPENAI_API_KEY,'content-type':'application/json'},timeout});
   const value=String(response.data?.choices?.[0]?.message?.content||'').trim();
   if(value&&value.length<=140)return value;
  }
  if(provider==='anthropic'&&process.env.ANTHROPIC_API_KEY){
   const response=await axios.post('https://api.anthropic.com/v1/messages',{model:process.env.ANTHROPIC_MODEL||'claude-haiku-5-5',max_tokens:70,system:'Crie uma única chamada curta e honesta em português brasileiro para divulgar um produto em grupo de WhatsApp. Não invente preço, desconto, estoque, urgência, frete ou características. Não use markdown nem hashtags. Máximo de 90 caracteres.',messages:[{role:'user',content:'Produto: '+title}]},{headers:{'x-api-key':process.env.ANTHROPIC_API_KEY,'anthropic-version':'2023-06-01','content-type':'application/json'},timeout});
   const value=String(response.data?.content?.find((part:any)=>part.type==='text')?.text||'').trim();
   if(value&&value.length<=140)return value;
  }
 }catch(error){writeLog('warn','LLM indisponível; usando template local: '+(axios.isAxiosError(error)?String(error.response?.status||error.code||error.message):String(error)));}
 return templates[Math.floor(Math.random()*templates.length)];
}
function money(v:number){return v.toLocaleString('pt-BR',{style:'currency',currency:'BRL'});}
async function sendProduct(agent:any,product:any){
 const token=await getAccessToken();const item=(await axios.get(`https://api.mercadolibre.com/items/${product.item_id}`,{headers:{Authorization:`Bearer ${token}`},timeout:15000})).data;
 if(item.status!=='active'||item.available_quantity===0)throw new Error('Anúncio inativo ou sem estoque.');
 const old=Number(item.original_price||0),price=Number(item.price||0),discount=old>price&&old>0?Math.round((1-price/old)*100):0;
 const title=String(item.title||'Produto Mercado Livre').slice(0,180);
 const slogan=await generateSlogan(title);
 const message=[slogan,'',`*${title}*` ,old>price?`De: ~${money(old)}~`:'',`Por: *${money(price)}*`,discount?`🔥 ${discount}% de desconto`:'',item.shipping?.free_shipping?'🚚 *Frete grátis*':'', '',product.affiliate_link,'','_Preço e disponibilidade podem mudar sem aviso._'].filter(Boolean).join('\n');
 const recent=db.prepare('SELECT sent_at FROM sends WHERE item_id=? AND agent_id=? ORDER BY id DESC LIMIT 1').get(product.item_id,agent.id) as any;
 if(recent&&Date.now()-new Date(recent.sent_at+'Z').getTime()<COOLDOWN_DAYS*86400000)throw new Error('Produto em período de cooldown.');
 if(waStatus!=='conectado'||!sock)throw new Error('WhatsApp não está conectado.');
 await sock.sendPresenceUpdate('composing',agent.group_jid);await new Promise(r=>setTimeout(r,2000+Math.random()*2000));await sock.sendPresenceUpdate('paused',agent.group_jid);
 let status='sent';
 try{
  const image=item.pictures?.[0]?.secure_url||item.thumbnail;
  let imageBuffer:Buffer|null=null;
  if(image){try{const img=await axios.get(image.replace(/-I\./,'-O.'),{responseType:'arraybuffer',timeout:12000});imageBuffer=Buffer.from(img.data);}catch(error){writeLog('warn',`Imagem indisponível para ${product.item_id}; enviando somente texto.`);}}
  if(imageBuffer)await sock.sendMessage(agent.group_jid,{image:imageBuffer,caption:message});
  else await sock.sendMessage(agent.group_jid,{text:message});
 }catch(error){throw error;}
 db.prepare('INSERT INTO sends(agent_id,item_id,title,price,affiliate_link,message,status) VALUES(?,?,?,?,?,?,?)').run(agent.id,product.item_id,title,price,product.affiliate_link,message,status);
 setSetting('last_category_'+agent.id,String(product.category||'geral'));
 writeLog('info',`Enviado ${product.item_id} para ${agent.name}.`);
}
async function runCampaign(){
 if(isRunning||setting('paused','false')==='true')return;
 isRunning=true;lastCycle=new Date().toISOString();setSetting('last_cycle_at',String(Date.now()));
 try{
  const hour=Number(new Intl.DateTimeFormat('en-US',{timeZone:TZ,hour:'2-digit',hourCycle:'h23'}).format(new Date()));
  const inWindow=START_HOUR<=END_HOUR?hour>=START_HOUR&&hour<END_HOUR:hour>=START_HOUR||hour<END_HOUR;
  if(!inWindow){writeLog('info','Fora da janela de operação; ciclo ignorado.');return;}
  const agents=db.prepare('SELECT * FROM agents WHERE enabled=1 ORDER BY id').all() as any[];
  const products=db.prepare('SELECT * FROM products WHERE active=1 ORDER BY id').all() as any[];
  if(!agents.length||!products.length){writeLog('warn','Cadastre ao menos um agente e um produto ativo.');return;}
  for(const agent of agents){
   const eligible=products.filter(p=>!db.prepare("SELECT 1 FROM sends WHERE item_id=? AND agent_id=? AND datetime(sent_at)>datetime('now',?)").get(p.item_id,agent.id,'-'+COOLDOWN_DAYS+' days'));
   const lastCategory=setting('last_category_'+agent.id,'');
   const candidate=eligible.find(p=>String(p.category||'geral')!==lastCategory)||eligible[0];
   if(candidate){const delay=(JITTER_MIN+Math.random()*(JITTER_MAX-JITTER_MIN))*1000;await new Promise(r=>setTimeout(r,delay));try{await sendProduct(agent,candidate)}catch(e){writeLog('warn',`Agente ${agent.name}: ${String(e)}`)}}
  }
 }catch(e){writeLog('error',`Falha no ciclo: ${String(e)}`)}finally{isRunning=false;}
}
const server=app.listen(PORT,process.env.WEB_HOST||'0.0.0.0',()=>writeLog('info',`Painel web iniciado na porta ${PORT}.`));
void connectWhatsApp();
cron.schedule('* * * * *',()=>{const last=Number(setting('last_cycle_at','0'));if(Date.now()-last>=INTERVAL_MINUTES*60000)void runCampaign()},{timezone:TZ});
if(process.env.RUN_ON_START==='true')setTimeout(()=>void runCampaign(),5000);
async function shutdown(){if(stopped)return;stopped=true;writeLog('info','Encerrando aplicação...');if(reconnectTimer)clearTimeout(reconnectTimer);try{await new Promise<void>(resolve=>server.close(()=>resolve()))}catch{}try{sock?.end(undefined)}catch{}try{db.pragma('wal_checkpoint(TRUNCATE)');db.close()}catch{}process.exit(0);}
process.on('SIGINT',()=>void shutdown());process.on('SIGTERM',()=>void shutdown());
