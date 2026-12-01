// Runtime profiles: loopback (local lab), staging (dev.marizverso.com QA) and production (marizverso.com, B-004 S-404).
// No proxy trust or external listener is enabled here; origins must be set explicitly for deployed profiles.
const profile=process.env.MZ_RUNTIME_PROFILE||'loopback';
const loopback='http://127.0.0.1:41751';
const stage='https://dev.marizverso.com';
const stageRuth='https://dev-ruth.marizverso.com';
const prod='https://marizverso.com';
const prodRuth='https://ruth.marizverso.com';
if(!['loopback','staging','production'].includes(profile))throw Error('Unsupported runtime profile');
export const STAGING=profile==='staging';
export const PRODUCTION=profile==='production';
// A deployed server (staging or production): secure cookies, operator-provided integrations, admin-only provisioning.
export const DEPLOYED=STAGING||PRODUCTION;
const configured=process.env.MZ_PUBLIC_ORIGIN;
const configuredRuth=process.env.MZ_RUTH_ORIGIN;
if(PRODUCTION?(configured!==prod||configuredRuth!==prodRuth):STAGING?(configured!==stage||configuredRuth!==stageRuth):(configured&&configured!==loopback||configuredRuth))throw Error('Explicit origins required');
if(DEPLOYED&&process.env.MZ_LOCAL_WEB_QA)throw Error('Web QA cannot be enabled on a deployed server');
export const ORIGIN=PRODUCTION?prod:STAGING?stage:loopback;
export const EXPECTED_HOST=new URL(ORIGIN).host;
export const RUTH_ORIGIN=PRODUCTION?prodRuth:STAGING?stageRuth:'https://ruth.marizverso.com';
// rc6a (PLAN-MZ-FECHAMENTO B-D1): cliente de login do Dota86. Produção: só o dota86-dev (D3); laboratório: front Vite local.
const prodDota86='https://dota86-dev.marizverso.com';
const configuredDota86=process.env.MZ_DOTA86_ORIGIN;
if(configuredDota86&&(!DEPLOYED||configuredDota86!==prodDota86))throw Error('Unsupported Dota86 origin');
export const DOTA86_ORIGIN=DEPLOYED?(configuredDota86||null):'http://127.0.0.1:5173';
export const COOKIE_PREFIX=PRODUCTION?'mz':STAGING?'mz_staging':'mz_lab';

if(process.env.MZ_TEST_SMTP_ENABLED&&(!STAGING||process.env.MZ_TEST_SMTP_ENABLED!=='1'))throw Error('Test SMTP requires staging profile');
export const TEST_SMTP=STAGING&&process.env.MZ_TEST_SMTP_ENABLED==='1';
// Laboratory banners and test-only hints (fictional mailbox, example.invalid guidance): never in production.
export const LAB_NOTICE=!PRODUCTION;
