import {spawnSync} from 'node:child_process';
const run=spawnSync(process.execPath,['--test','tests/sadhanaXpDatabase.test.mjs'],{stdio:'inherit',env:{...process.env,SADHANA_TEST_ENGINE:'postgres'}});
process.exit(run.status??1);
