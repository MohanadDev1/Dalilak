// Attach only Git metadata to an extracted recovery ZIP. Never commits or pushes.
import {execFileSync} from "node:child_process";
import {existsSync, mkdtempSync, renameSync, rmSync} from "node:fs";
import {fileURLToPath} from "node:url";
import {dirname, join} from "node:path";
const root = fileURLToPath(new URL("../", import.meta.url));
const upstream = "https://github.com/MohanadDev1/Dalilak.git";
const expected = "b0235259805fc669abbb6a8aad5e78fd150c0113";
const branch = "rebuild/laravel-v2";
const run = (cwd, ...args) => execFileSync("git", args, {
    cwd, encoding:"utf8", timeout:120000, stdio:["ignore","pipe","pipe"],
    env:{ ...process.env, GIT_TERMINAL_PROMPT:"0" }
}).trim();
function attach(){
  if (existsSync(join(root,".git"))) throw new Error("يوجد مستودع محلي بالفعل. افحص الفرع الحالي وتابع منه.");
  for (const f of ["backend/composer.lock","recovery/STATUS.md","package-lock.json","src/lib/env.ts"]) {
    if (!existsSync(join(root,f))) throw new Error("الملفات غير مكتملة.");
  }
  for (const name of ["GIT_DIR","GIT_WORK_TREE","GIT_INDEX_FILE","GIT_COMMON_DIR","GIT_OBJECT_DIRECTORY"]) {
    if (process.env[name]) throw new Error("افتح جلسة طرفية عادية دون تغيير مسارات Git.");
  }
  run(root,"--version");
  let parent=false;
  try { run(root,"rev-parse","--git-dir"); parent=true; }
  catch (e) { if(e.status!==128) throw e; }
  if(parent) throw new Error("استخرج المجلد خارج المستودعات الأخرى.");
  const temp=mkdtempSync(join(dirname(root.replace(/[\\/]$/,"")),".dalilak-attach-"));
  try {
    run(temp,"init","-q","--initial-branch="+branch);
    run(temp,"remote","add","origin",upstream);
    run(temp,"fetch","--no-tags","origin","refs/heads/main:refs/remotes/origin/main");
    if (run(temp,"rev-parse","refs/remotes/origin/main")!==expected)
        throw new Error("تغير main منذ تجهيز الحزمة. قارن التغييرات في نسخة منفصلة قبل المتابعة.");
    if (run(temp,"ls-remote","--heads","origin","refs/heads/"+branch))
        throw new Error("يوجد فرع استعادة محفوظ. استنسخه واستأنف منه دون استبداله.");
    run(temp,"update-ref","refs/heads/"+branch,expected);
    run(temp,"read-tree",expected);
    if (existsSync(join(root,".git"))) throw new Error("ظهر مستودع جديد. أوقف الإرفاق.");
    renameSync(join(temp,".git"),join(root,".git"));
    console.log("جاهز محلياً على الفرع",branch,expected,"لم يتم الرفع بعد");
  } finally { rmSync(temp,{recursive:true,force:true}); }
}
try { attach(); } catch (e) {
  console.error(e.status===undefined?e.message:"تعذر جلب بيانات Git. تحقق من صلاحيات المستودع والاتصال.");
  process.exitCode=1;
}
