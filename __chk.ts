import { buildDossier } from './vendor/makefun-board.ts';
import { writeFileSync } from 'node:fs';
const d = buildDossier(process.env.MAKEFUN_OUTPUT_DIR ?? '/output', { text_max_bytes: 65536 });
const s = typeof d === 'string' ? d : JSON.stringify(d);
writeFileSync('/tmp/dossier.ref.json', s);
console.log('LEN', Buffer.byteLength(s));
