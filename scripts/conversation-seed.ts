import { seedConversation } from '../src/modules/conversation/seed';
seedConversation().then(() => process.exit(0), (e) => { console.error(e); process.exit(1); });
