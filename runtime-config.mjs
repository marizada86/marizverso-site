// Candidate-only configuration. No proxy trust or external listener is enabled here.
const profile=process.env.MZ_RUNTIME_PROFILE||'loopback';
const loopback='http://127.0.0.1:41751';
const stage='https://dev.marizverso.com';
const stageRuth='https://dev-ruth.marizverso.com';
if(!['loopback','staging'].includes(profile))throw Error('Unsupported candidate runtime profile');
export const STAGING=profile==='staging';
const configured=process.env.MZ_PUBLIC_ORIGIN;
const configuredRuth=process.env.MZ_RUTH_ORIGIN;
if(STAGING?(configured!==stage||configuredRuth!==stageRuth):(configured&&configured!==loopback||configuredRuth))throw Error('Explicit candidate origins required');
if(STAGING&&process.env.MZ_LOCAL_WEB_QA)throw Error('Web QA cannot be enabled in staging');
export const ORIGIN=STAGING?stage:loopback;
export const EXPECTED_HOST=new URL(ORIGIN).host;
export const RUTH_ORIGIN=STAGING?stageRuth:'https://ruth.marizverso.com';
export const COOKIE_PREFIX=STAGING?'mz_staging':'mz_lab';

if(process.env.MZ_TEST_SMTP_ENABLED&&(!STAGING||process.env.MZ_TEST_SMTP_ENABLED!=='1'))throw Error('Test SMTP requires staging profile');
export const TEST_SMTP=STAGING&&process.env.MZ_TEST_SMTP_ENABLED==='1';
// Laboratory banners and test-only hints (fictional mailbox, example.invalid guidance). Every supported profile today is non-production.
export const LAB_NOTICE=profile==='loopback'||profile==='staging';
