import { execSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

execSync('npx next build', { stdio: 'inherit', env: { ...process.env, GITHUB_PAGES: 'true', NEXT_PUBLIC_STATIC_EXPORT: 'true', NEXT_PUBLIC_BASE_PATH: process.env.NEXT_PUBLIC_BASE_PATH ?? '/PDF2CBT' } });
const outDir = path.join(process.cwd(), 'out');
if (fs.existsSync(outDir)) fs.writeFileSync(path.join(outDir, '.nojekyll'), '');
