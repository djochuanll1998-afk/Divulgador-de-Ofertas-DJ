import 'dotenv/config';
import pino from 'pino';
import qrcode from 'qrcode-terminal';
import makeWASocket, { useMultiFileAuthState, fetchLatestBaileysVersion, DisconnectReason } from '@whiskeysockets/baileys';

async function main() {
  const authDir = process.env.AUTH_DIR || './auth_info_baileys';
  const { state, saveCreds } = await useMultiFileAuthState(authDir);
  const { version } = await fetchLatestBaileysVersion();
  const sock = makeWASocket({ version, auth: state, logger: pino({ level: 'silent' }) as any, browser: ['Ofertas DJ', 'Chrome', '1.0.0'], markOnlineOnConnect: false, syncFullHistory: false });
  sock.ev.on('creds.update', saveCreds);
  sock.ev.on('connection.update', async update => {
    if (update.qr) { console.log('Escaneie o QR pelo WhatsApp > Aparelhos conectados:'); qrcode.generate(update.qr, { small: true }); }
    if (update.connection === 'open') {
      try {
        const groups = await sock.groupFetchAllParticipating();
        const rows = Object.entries(groups).map(([jid, group]) => ({ name: group.subject || '(sem nome)', jid })).sort((a,b) => a.name.localeCompare(b.name));
        console.log('\nGrupos disponíveis:\n');
        for (const group of rows) console.log(group.name + ' | ' + group.jid);
      } catch (error) { console.error('Não foi possível listar os grupos:', error); }
      finally { sock.end(undefined); process.exit(0); }
    }
    if (update.connection === 'close') {
      const code = (update.lastDisconnect?.error as any)?.output?.statusCode;
      if (code === DisconnectReason.loggedOut) console.error('Sessão desconectada. Remova a pasta de autenticação e pareie novamente.');
      process.exit(code === DisconnectReason.loggedOut ? 1 : 0);
    }
  });
}
main().catch(error => { console.error(error); process.exit(1); });
