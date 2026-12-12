import { buildDossier } from './vendor/makefun-board.ts';
import { writeFileSync } from 'node:fs';
const d = buildDossier('D:/makefun-bot/work/token-radar-01/tmp_o1', { text_max_bytes: 65536 });
const s = typeof d === 'string' ? d : JSON.stringify(d);
writeFileSync(r'D:\makefun-bot\work\token-radar-01\tmp_o1\dossier.ref.json', s);
console.log('LEN', Buffer.byteLength(s));
