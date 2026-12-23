const fs = require('node:fs');
const path = require('node:path');
const source = path.join(process.cwd(), 'src', 'web');
const target = path.join(process.cwd(), 'dist', 'web');
if (fs.existsSync(source)) fs.cpSync(source, target, { recursive: true });
