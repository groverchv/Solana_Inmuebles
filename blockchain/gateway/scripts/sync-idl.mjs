// Copia los IDLs generados por `anchor build` desde el build de WSL al gateway.
// Uso: npm run sync-idl  (requiere WSL con el build en ~/agri-build)
import { execSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';

const IDLS = ['agri_registry', 'agri_escrow', 'agri_payments'];
mkdirSync(new URL('../idl/', import.meta.url), { recursive: true });

for (const name of IDLS) {
  const out = execSync(`wsl -d Ubuntu -- bash -c "cat ~/agri-build/target/idl/${name}.json"`, {
    encoding: 'utf8',
    shell: 'bash',
  });
  const path = new URL(`../idl/${name}.json`, import.meta.url);
  writeFileSync(path, out);
  console.log(`synced ${name}.json (${out.length} bytes)`);
}
console.log('IDLs sincronizados');
