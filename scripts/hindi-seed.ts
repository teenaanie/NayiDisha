import { seedHindi } from '../src/modules/hinditutor/seed';
seedHindi().then(() => process.exit(0), (e) => { console.error(e); process.exit(1); });
