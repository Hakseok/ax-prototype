// npm run send:package — upload the server package to the server's receive.ps1 (D-85), the same
// request as `curl.exe -T <zip> -H "X-Token: …" http://172.30.162.128:8090/<zip>`.
// Settings come from the environment, never from the repository:
//   AX_DEPLOY_URL   (default http://172.30.162.128:8090)   AX_DEPLOY_TOKEN (required)
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
const name = `ax-prototype-${pkg.version}.zip`;
const file = path.join(root, 'dist/package', name);
const url = `${(process.env.AX_DEPLOY_URL ?? 'http://172.30.162.128:8090').replace(/\/$/, '')}/${name}`;
const token = process.env.AX_DEPLOY_TOKEN;
if (!token) throw new Error('AX_DEPLOY_TOKEN이 없습니다 (receive.ps1이 보여 주는 토큰)');
if (!fs.existsSync(file)) throw new Error(`${file} 없음: 먼저 npm run package:server`);

const body = fs.readFileSync(file);
console.log(`send:package — ${name} (${(body.length / 1048576).toFixed(1)} MB) → ${url}`);
const res = await fetch(url, { method: 'PUT', headers: { 'X-Token': token, 'Content-Type': 'application/zip' }, body });
console.log(`send:package — ${res.status} ${await res.text()}`.trim());
if (!res.ok) process.exit(1);
console.log(`서버: D:\\incoming\\${name} 확인 후 압축을 풀고 install.ps1 실행 (docs/deploy.md)`);
