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
// Vínculo do Discord (Dotinha86): sem MZ_DISCORD_FILE não há página nem origem do Discord no form-action.
if(process.env.MZ_DISCORD_FILE&&!DEPLOYED)throw Error('MZ_DISCORD_FILE requires a deployed profile');
export const DISCORD_ORIGIN=process.env.MZ_DISCORD_FILE?'https://discord.com':null;
// rc6b: Dota86 wallet routes (off by default, D3) and the weekly Marizete renewal while in testing (B-W, D8-D12).
export const DOTA86_WALLET_ENABLED=process.env.MZ_DOTA86_WALLET_ENABLED==='1';
if(DOTA86_WALLET_ENABLED&&!DOTA86_ORIGIN)throw Error('Dota86 wallet requires the Dota86 origin');
// Conversão de Marizetes em Diamantes (PLAN-DOTA86-073): desligada por padrão; só vale com a carteira do Dota86 ligada.
export const DOTA86_DIAMONDS_ENABLED=process.env.MZ_DOTA86_DIAMONDS==='1';
// Encerra as cotações antigas do Dota86 (assinaturas e melhorias por Marizetes); aberta por padrão.
export const DOTA86_LEGACY_CLOSED=process.env.MZ_DOTA86_LEGACY_CLOSED==='1';
const resetAmount=process.env.MZ_WALLET_RESET_AMOUNT===undefined?100:Number(process.env.MZ_WALLET_RESET_AMOUNT);
if(!Number.isSafeInteger(resetAmount)||resetAmount<1||resetAmount>10000)throw Error('Invalid weekly reset amount');
// Test clock: never in production (it would let anyone's deployment pretend a Thursday).
if(process.env.MZ_WALLET_RESET_NOW&&(PRODUCTION||!Number.isFinite(Date.parse(process.env.MZ_WALLET_RESET_NOW))))throw Error('Invalid weekly reset test clock');
export const WEEKLY_RESET={enabled:process.env.MZ_WALLET_WEEKLY_RESET==='1',amount:resetAmount,
 now:process.env.MZ_WALLET_RESET_NOW?()=>Date.parse(process.env.MZ_WALLET_RESET_NOW):()=>Date.now(),
 from:process.env.MZ_WALLET_RESET_FROM||null};
// Optional start: a Thursday (YYYY-MM-DD). Validated again by createWeeklyReset; refused here at startup.
if(WEEKLY_RESET.from&&!(/^\d{4}-\d{2}-\d{2}$/.test(WEEKLY_RESET.from)&&new Date(WEEKLY_RESET.from+'T00:00:00Z').getUTCDay()===4))throw Error('Invalid weekly reset start');
// Recepção de Relatórios de Conhecimento da Atena (SPEC-034): desligada por padrão. Liga a API /api/kr/*, a página de envio e a fila da administração.
export const KR_INTAKE_ENABLED=process.env.MZ_KR_INTAKE==='1';
export const COOKIE_PREFIX=PRODUCTION?'mz':STAGING?'mz_staging':'mz_lab';

if(process.env.MZ_TEST_SMTP_ENABLED&&(!STAGING||process.env.MZ_TEST_SMTP_ENABLED!=='1'))throw Error('Test SMTP requires staging profile');
export const TEST_SMTP=STAGING&&process.env.MZ_TEST_SMTP_ENABLED==='1';
// Laboratory banners and test-only hints (fictional mailbox, example.invalid guidance): never in production.
export const LAB_NOTICE=!PRODUCTION;
