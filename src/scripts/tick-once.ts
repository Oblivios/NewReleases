import { runAllOnce } from '../scheduler.js';

await runAllOnce();
console.log('Tick complete.');
process.exit(0);
