// Mban hapur mjedisin e testeve për punë të përsëritur dhe për ta provuar aplikacionin me dorë.
import { start, PORTS } from './environment.mjs';
const env = await start();
console.log(`Gati: http://127.0.0.1:${PORTS.app} (Ctrl+C për ta mbyllur)`);
for (const s of ['SIGINT', 'SIGTERM']) process.on(s, () => env.stop().finally(() => process.exit(0)));
