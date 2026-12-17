import {execFileSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {realpathSync} from 'node:fs';
const root = realpathSync(fileURLToPath(new URL('../', import.meta.url)));
const branch = 'rebuild/laravel-v2';
const ref = 'refs/heads/' + branch;
const git = (...args) => execFileSync('git',args,{cwd:root,encoding:'utf8',stdio:['ignore','pipe','pipe'],timeout:60000}).trim();
function requireState(ok, reason) { if (!ok) throw new Error(reason); }
try {
  requireState(realpathSync(git('rev-parse','--show-toplevel'))===root,'مجلد Git غير مطابق');
  requireState(git('symbolic-ref','HEAD')===ref,'فرع العمل غير مطابق');
  for (const options of [[],['--push']]) {
    const url = git('remote','get-url',...options,'--all','origin');
    requireState(/^(?:https:\/\/github\.com\/|git@github\.com:)MohanadDev1\/Dalilak(?:\.git)?$/i.test(url),'تحقق من عنوان origin');
  }
  const local = git('rev-parse','HEAD');
  const remote = git('ls-remote','--exit-code','--heads','origin',ref).split(/\s+/)[0];
  requireState(local===remote,'لم يصل آخر commit إلى الفرع البعيد');
  requireState(!git('status','--porcelain','--untracked-files=all'),'توجد ملفات غير محفوظة في آخر commit');
  for (const path of ['backend/composer.lock','backend/database/sql/marketplace.sql','recovery/STATUS.md']) git('cat-file','-e','HEAD:'+path);
  console.log('تم التحقق من تطابق آخر commit مع GitHub ونظافة مجلد العمل',branch,local);
} catch (error) {
  console.error('لم يثبت حفظ نسخة مطابقة على GitHub.', error.status===undefined ? error.message : 'تحقق من Git والاتصال والصلاحيات ووجود الفرع والملفات.');
  process.exitCode=1;
}
